import { describe, expect, it } from 'vitest';
import { AssetStore } from '../src/assets';
import { hasLegacyDocument, overwriteWarning, readFolder, writeFolder } from '../src/folder';

/** File System Access API の必要な部分だけをメモリ上に作る */
class Dir {
  kind = 'directory' as const;
  files = new Map<string, Uint8Array>();
  dirs = new Map<string, Dir>();
  constructor(public name: string) {}

  private missing = () => new DOMException('missing', 'NotFoundError');

  async getDirectoryHandle(name: string, options?: { create?: boolean }) {
    if (!this.dirs.has(name)) {
      if (!options?.create) throw this.missing();
      this.dirs.set(name, new Dir(name));
    }
    return this.dirs.get(name)!;
  }

  async getFileHandle(name: string, options?: { create?: boolean }) {
    if (!this.files.has(name) && !options?.create) throw this.missing();
    return {
      kind: 'file' as const,
      getFile: async () => new Blob([this.files.get(name)!.slice()]),
      createWritable: async () => {
        let data = new Uint8Array();
        return {
          write: async (chunk: Uint8Array) => void (data = chunk.slice()),
          close: async () => void this.files.set(name, data),
        };
      },
    };
  }

  async removeEntry(name: string) {
    if (!this.files.delete(name)) throw this.missing();
  }

  async *entries() {
    for (const name of this.files.keys()) yield [name, await this.getFileHandle(name)] as const;
  }
}

const handle = (dir: Dir) => dir as unknown as FileSystemDirectoryHandle;
const text = (data?: Uint8Array) => new TextDecoder().decode(data);

describe('フォルダ形式', () => {
  it('README.adoc・images・manifest.json を書いて読み戻せる', async () => {
    const dir = new Dir('doc');
    const store = new AssetStore();
    const image = store.add('図.png', 'image/png', new Uint8Array([1, 2]));
    await writeFolder(handle(dir), '== 本文\n', [image], store, { font: 'serif' });
    expect(text(dir.files.get('README.adoc'))).toBe('== 本文\n');
    expect([...dir.dirs.get('images')!.files.keys()]).toEqual(['図.png']);

    const other = new AssetStore();
    expect(await readFolder(handle(dir), other)).toEqual({
      source: '== 本文\n',
      format: 'asciidoc',
      settings: { font: 'serif' },
      managed: true,
    });
    expect(other.get(image)).toEqual(new Uint8Array([1, 2]));
  });

  it('消した画像は削除し、自分で置いたファイルは残す', async () => {
    const dir = new Dir('doc');
    const store = new AssetStore();
    const image = store.add('a.png', 'image/png', new Uint8Array([1]));
    await writeFolder(handle(dir), 'a', [image], store);
    dir.dirs.get('images')!.files.set('manual.png', new Uint8Array([9]));
    await writeFolder(handle(dir), 'b', [], store);
    expect([...dir.dirs.get('images')!.files.keys()]).toEqual(['manual.png']);
  });

  it('images/ の外は読み書きしない', async () => {
    const dir = new Dir('doc');
    const store = new AssetStore();
    store.set('images/../x', new Uint8Array([1]));
    dir.files.set('manifest.json', new TextEncoder().encode('{"format":"workdown","version":1,"images":["README.adoc","images/.."]}'));
    await writeFolder(handle(dir), 'a', ['images/../x'], store);
    expect([...dir.files.keys()].sort()).toEqual(['README.adoc', 'manifest.json']);
  });

  it('既存の README.adoc を上書きする前に警告する', async () => {
    const dir = new Dir('repo');
    expect(await overwriteWarning(handle(dir))).toBeNull();
    dir.files.set('README.adoc', new TextEncoder().encode('# 手書き'));
    expect(await overwriteWarning(handle(dir))).toContain('Workdown で作られたものではありません');
  });

  it('Markdown で保存した版 1 のフォルダを読める', async () => {
    const dir = new Dir('old');
    const encode = (t: string) => new TextEncoder().encode(t);
    dir.files.set('README.md', encode('# 旧'));
    dir.files.set('manifest.json', encode('{"format":"workdown","version":1}'));
    expect(await readFolder(handle(dir), new AssetStore())).toMatchObject({ source: '# 旧', format: 'markdown' });
    expect(await hasLegacyDocument(handle(dir))).toBe(true);
  });
});
