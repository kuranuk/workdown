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

/** 本文以外の文書全体の設定 */
export interface Settings {
  /** 本文の既定フォント (CSS の font-family) */
  font?: string;
}

export function packWd(
  markdown: string,
  imagePaths: Iterable<string>,
  store: AssetStore,
  settings: Settings = {},
): Uint8Array {
  const files: Zippable = {
    'manifest.json': strToU8(JSON.stringify({ format: FORMAT, version: VERSION, ...settings }, null, 2)),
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

export function unpackWd(bytes: Uint8Array, store: AssetStore): { markdown: string; settings: Settings } {
  const files = unzipSync(bytes);
  if (!files['document.md']) throw new Error('document.md がありません');
  const manifest = files['manifest.json'] ? JSON.parse(strFromU8(files['manifest.json'])) : {};
  if (manifest.version > VERSION) throw new Error('新しいバージョンで作られたファイルです');
  const settings: Settings = typeof manifest.font === 'string' ? { font: manifest.font } : {};
  store.clear();
  for (const [path, data] of Object.entries(files)) {
    if (path.startsWith('images/') && !path.endsWith('/')) store.set(path, data);
  }
  return { markdown: strFromU8(files['document.md']), settings };
}
