import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import type { AssetStore } from './assets';

/**
 * .wd の中身 (zip)
 *   manifest.json  形式とバージョン
 *   document.md    本文
 *   images/        画像
 */
export const FORMAT = 'workdown';
export const VERSION = 1;

export function packWd(markdown: string, imagePaths: Iterable<string>, store: AssetStore): Uint8Array {
  const files: Zippable = {
    'manifest.json': strToU8(JSON.stringify({ format: FORMAT, version: VERSION }, null, 2)),
    'document.md': strToU8(markdown),
  };
  for (const src of imagePaths) {
    let path = src;
    try {
      path = decodeURI(src);
    } catch {
      /* そのまま使う */
    }
    const data = store.get(path);
    // 画像は圧縮済みの形式が多いので無圧縮で格納する
    if (data) files[path] = [data, { level: 0 }];
  }
  return zipSync(files);
}

export function unpackWd(bytes: Uint8Array, store: AssetStore): string {
  const files = unzipSync(bytes);
  if (!files['document.md']) throw new Error('document.md がありません');
  if (files['manifest.json']) {
    const manifest = JSON.parse(strFromU8(files['manifest.json']));
    if (manifest.version > VERSION) throw new Error('新しいバージョンで作られたファイルです');
  }
  store.clear();
  for (const [path, data] of Object.entries(files)) {
    if (path.startsWith('images/') && !path.endsWith('/')) store.set(path, data);
  }
  return strFromU8(files['document.md']);
}
