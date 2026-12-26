/**
 * 文書フォルダの読み書き
 *   README.adoc    本文 (GitHub でフォルダを開くと表示される)
 *   images/        画像
 *   manifest.json  形式、バージョン、書き出した画像の一覧
 */
import type { AssetStore } from './assets';
export const FORMAT = 'workdown';
export const VERSION = 2;
export const DOCUMENT = 'README.adoc';
/** 版 1 (Markdown で保存していた版) の本文 */
const LEGACY = 'README.md';

/** 本文以外の文書全体の設定 */
export interface Settings {
  /** 本文の既定フォント (CSS の font-family) */
  font?: string;
}

interface Manifest {
  format: string;
  version: number;
  font?: string;
  images?: string[];
}

type Dir = FileSystemDirectoryHandle;

const notFound = (e: unknown) => e instanceof DOMException && e.name === 'NotFoundError';

async function read(dir: Dir, name: string): Promise<Uint8Array | null> {
  try {
    const file = await (await dir.getFileHandle(name)).getFile();
    return new Uint8Array(await file.arrayBuffer());
  } catch (e) {
    if (notFound(e)) return null;
    throw e;
  }
}

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

/** 内容が変わるときだけ書く (更新日時を無駄に変えない) */
async function write(dir: Dir, name: string, data: Uint8Array) {
  const old = await read(dir, name);
  if (old && same(old, data)) return;
  const stream = await (await dir.getFileHandle(name, { create: true })).createWritable();
  await stream.write(data.slice());
  await stream.close();
}

/** このアプリが書いた manifest.json なら中身を返す */
async function readManifest(dir: Dir): Promise<Manifest | null> {
  const data = await read(dir, 'manifest.json');
  if (!data) return null;
  try {
    const manifest = JSON.parse(new TextDecoder().decode(data));
    return manifest?.format === FORMAT ? manifest : null;
  } catch {
    return null; // Git の競合マーカーが入った場合など
  }
}

async function imagesDir(dir: Dir, create: boolean): Promise<Dir | null> {
  try {
    return await dir.getDirectoryHandle('images', { create });
  } catch (e) {
    if (notFound(e)) return null;
    throw e;
  }
}

/** images/ 直下のファイル名として安全なものだけを受け付ける */
const imageName = (path: string) => /^images\/([^/\\]+)$/.exec(path)?.[1].replace(/^\.\.?$/, '') || null;

export interface FolderContent {
  source: string;
  format: 'asciidoc' | 'markdown';
  settings: Settings;
  /** このアプリが書き出したフォルダか */
  managed: boolean;
}

export async function readFolder(dir: Dir, store: AssetStore): Promise<FolderContent> {
  let data = await read(dir, DOCUMENT);
  const format = data ? 'asciidoc' : 'markdown';
  data ??= (await read(dir, LEGACY)) ?? (await read(dir, 'document.md'));
  if (!data) throw new Error(`${DOCUMENT} がありません`);
  const manifest = await readManifest(dir);
  if (manifest && manifest.version > VERSION) throw new Error('新しいバージョンで作られた文書です');
  const images: [string, Uint8Array][] = [];
  const sub = await imagesDir(dir, false);
  if (sub) {
    for await (const [name, handle] of sub.entries()) {
      if (handle.kind !== 'file') continue;
      images.push([`images/${name}`, new Uint8Array(await (await handle.getFile()).arrayBuffer())]);
    }
  }
  store.clear();
  images.forEach(([path, bytes]) => store.set(path, bytes));
  return {
    source: new TextDecoder().decode(data),
    format,
    settings: typeof manifest?.font === 'string' ? { font: manifest.font } : {},
    managed: !!manifest,
  };
}

/** 版 1 が書いた README.md が残っているか。残っていると GitHub では古い方が表示される */
export async function hasLegacyDocument(dir: Dir): Promise<boolean> {
  return (await readManifest(dir))?.version === 1 && !!(await read(dir, LEGACY));
}

export const removeLegacyDocument = (dir: Dir) => dir.removeEntry(LEGACY);

/** 保存先として選ばれたフォルダに、上書きすると失われる文書があるか */
export async function overwriteWarning(dir: Dir): Promise<string | null> {
  if (!(await read(dir, DOCUMENT))) return null;
  return (await readManifest(dir))
    ? `「${dir.name}」には別の文書があります。上書きしますか？`
    : `「${dir.name}」の ${DOCUMENT} は Workdown で作られたものではありません。上書きしますか？`;
}

export async function writeFolder(
  dir: Dir,
  source: string,
  imagePaths: Iterable<string>,
  store: AssetStore,
  settings: Settings = {},
) {
  const previous = (await readManifest(dir))?.images ?? [];
  const images: [string, string, Uint8Array][] = [];
  for (const src of imagePaths) {
    let path = src;
    try {
      path = decodeURI(src);
    } catch {
      /* そのまま使う */
    }
    const name = imageName(path);
    const data = store.get(path);
    if (name && data) images.push([path, name, data]);
  }
  images.sort(([a], [b]) => (a < b ? -1 : 1));

  if (images.length) {
    const sub = (await imagesDir(dir, true))!;
    for (const [, name, data] of images) await write(sub, name, data);
  }
  await write(dir, DOCUMENT, new TextEncoder().encode(source));
  const manifest: Manifest = { format: FORMAT, version: VERSION, ...settings, images: images.map(([path]) => path) };
  await write(dir, 'manifest.json', new TextEncoder().encode(JSON.stringify(manifest, null, 2) + '\n'));

  // 本文から消えた画像のうち、このアプリが書き出したものだけを削除する
  const kept = new Set(images.map(([path]) => path));
  const sub = await imagesDir(dir, false);
  for (const path of previous) {
    const name = typeof path === 'string' ? imageName(path) : null;
    if (!sub || !name || kept.has(path)) continue;
    try {
      await sub.removeEntry(name);
    } catch (e) {
      if (!notFound(e)) throw e;
    }
  }
}
