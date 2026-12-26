/** 文書に埋め込む画像。キーは文書フォルダ内の相対パス (images/xxx.png) */
const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
};

const extOf = (name: string) => name.split('.').pop()?.toLowerCase() ?? '';

export class AssetStore {
  private files = new Map<string, Uint8Array>();
  private urls = new Map<string, string>();

  clear() {
    this.urls.forEach((u) => URL.revokeObjectURL(u));
    this.urls.clear();
    this.files.clear();
  }

  paths() {
    return [...this.files.keys()];
  }

  set(path: string, data: Uint8Array) {
    this.files.set(path, data);
  }

  get(path: string) {
    return this.files.get(path);
  }

  /** 画像を追加して相対パスを返す。同じ内容なら使い回し、名前が衝突したら連番を付ける */
  add(name: string, mime: string, data: Uint8Array): string {
    let ext = extOf(name);
    if (!MIME[ext]) ext = Object.keys(MIME).find((k) => MIME[k] === mime) ?? 'png';
    const base =
      name.replace(/\.[^.]*$/, '').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '') || 'image';
    for (let i = 1; ; i++) {
      const path = `images/${base}${i > 1 ? `-${i}` : ''}.${ext}`;
      const old = this.files.get(path);
      if (!old) {
        this.files.set(path, data);
        return path;
      }
      if (old.length === data.length && old.every((b, j) => b === data[j])) return path;
    }
  }

  addDataUrl(url: string): string | null {
    const m = /^data:(image\/[\w.+-]+);base64,(.*)$/s.exec(url);
    if (!m) return null;
    try {
      const data = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
      return this.add('image', m[1], data);
    } catch {
      return null;
    }
  }

  /** 文書に書かれた画像の場所に対応する、埋め込み画像のパス */
  resolve(src: string): string | null {
    let path = src;
    try {
      path = decodeURI(src);
    } catch {
      /* そのまま使う */
    }
    // :imagesdir: images を使う文書では「images/」が省略される
    return [path, `images/${path}`].find((p) => this.files.has(p)) ?? null;
  }

  /** <img> に渡す URL。埋め込み画像でなければそのまま返す */
  url(src: string): string {
    const path = this.resolve(src);
    if (!path) return src;
    const data = this.files.get(path)!;
    let url = this.urls.get(path);
    if (!url) {
      url = URL.createObjectURL(new Blob([data.slice()], { type: MIME[extOf(path)] }));
      this.urls.set(path, url);
    }
    return url;
  }
}

export const assets = new AssetStore();
