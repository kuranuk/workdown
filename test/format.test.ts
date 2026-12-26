// @vitest-environment jsdom
import { getSchema } from '@tiptap/core';
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { AssetStore } from '../src/assets';
import { cssValue } from '../src/css';
import { extensions } from '../src/extensions';
import { docToMarkdown, markdownToDoc } from '../src/markdown';
import { packWd, unpackWd } from '../src/wdfile';

const schema = getSchema(extensions());

const text = (t: string, ...marks: object[]) => ({ type: 'text', text: t, ...(marks.length ? { marks } : {}) });
const p = (...content: object[]) => ({ type: 'paragraph', content });
const cell = (type: string, t: string, attrs = {}) => ({ type, attrs, content: [p(text(t))] });
const row = (...content: object[]) => ({ type: 'tableRow', content });
const table = (...content: object[]) => ({ type: 'table', content });
const list = (type: string, item: string, t: string, attrs = {}) => ({
  type,
  content: [{ type: item, attrs, content: [p(text(t))] }],
});

function roundTrip(...content: object[]) {
  const doc = schema.nodeFromJSON({ type: 'doc', content });
  const markdown = docToMarkdown(doc);
  expect(markdownToDoc(markdown, schema).toJSON()).toEqual(doc.toJSON());
  return markdown;
}

describe('Markdown 変換', () => {
  it('単純な表は GFM の表になる', () => {
    const md = roundTrip(table(row(cell('tableHeader', '品名'), cell('tableHeader', 'a|b')), row(cell('tableCell', 'りんご'), cell('tableCell', '100'))));
    expect(md).toContain('| 品名 | a\\|b |');
    expect(md).not.toContain('<table');
  });

  it('列幅・塗り・列揃え・セル内改行は Markdown の表のまま保持する', () => {
    const right = (t: string) => ({ type: 'paragraph', attrs: { textAlign: 'right' }, content: [text(t)] });
    const lines = p(text('上'), { type: 'hardBreak' }, text('下'));
    const fill = cssValue('background-color', '#dbe9f7');
    const md = roundTrip(
      table(
        row(cell('tableHeader', '品名', { colwidth: [120] }), { type: 'tableHeader', content: [right('金額')] }),
        row({ type: 'tableCell', attrs: { colwidth: [120], backgroundColor: fill }, content: [lines] }, {
          type: 'tableCell',
          content: [right('100')],
        }),
      ),
    );
    expect(md).toContain('<!-- table {"widths":[120,null],');
    expect(md).toContain('| --- | ---: |\n| 上<br>下 | 100 |');
    expect(md).not.toContain('<table');
  });

  it('日本語に隣接する太字があっても表は Markdown のまま', () => {
    const bold = p(text('は'), text('「重要」', { type: 'bold' }), text('です'));
    const md = roundTrip(table(row(cell('tableHeader', 'a')), row({ type: 'tableCell', content: [bold] })));
    expect(md).toContain('| は<strong>「重要」</strong>です |');
  });

  it('行を追加して列幅が欠けたセルは、列の幅にそろえる', () => {
    const doc = schema.nodeFromJSON({
      type: 'doc',
      content: [table(row(cell('tableHeader', 'a', { colwidth: [90] })), row(cell('tableCell', 'b')))],
    });
    const md = docToMarkdown(doc);
    expect(md).not.toContain('<table');
    expect(markdownToDoc(md, schema).firstChild!.lastChild!.firstChild!.attrs.colwidth).toEqual([90]);
  });

  it('表の後ろの空段落と余分な空行は出力しない', () => {
    const doc = schema.nodeFromJSON({
      type: 'doc',
      content: [table(row(cell('tableHeader', 'a'))), { type: 'paragraph' }],
    });
    expect(docToMarkdown(doc)).toBe('| a |\n| --- |\n');
  });

  it('結合した表は行ごとに改行した HTML で保持する', () => {
    const md = roundTrip(
      table(
        row(cell('tableHeader', '見出し', { colspan: 2 })),
        row(cell('tableCell', 'A', { backgroundColor: 'rgb(219, 233, 247)' }), cell('tableCell', 'B', { colwidth: [120] })),
      ),
    );
    expect(md).toContain('<table>\n<tbody>\n<tr>\n<th colspan="2"><p>見出し</p></th>\n</tr>');
  });

  it('日本語に隣接する太字が壊れない', () => {
    roundTrip(p(text('これは'), text('「重要」', { type: 'bold' }), text('です')));
  });

  it('書式・揃え・記号', () => {
    const md = roundTrip(
      { type: 'heading', attrs: { level: 2 }, content: [text('題名')] },
      { type: 'paragraph', attrs: { textAlign: 'center' }, content: [text('中央')] },
      p(text('<b>タグ</b> &amp; *記号* [x]')),
      p(text('赤', { type: 'textStyle', attrs: { color: cssValue('color', '#d32f2f') } }), text('下線', { type: 'underline' }), text('x`y', { type: 'code' })),
      { type: 'paragraph' },
      { type: 'pageBreak' },
      { type: 'codeBlock', content: [text('a\n\n```\nb')] },
    );
    expect(md).toContain('## 題名');
    expect(md).toContain('<span style="color: rgb(211, 47, 47)">赤</span>');
  });

  it('リスト', () => {
    const md = roundTrip(
      list('bulletList', 'listItem', 'あ'),
      list('bulletList', 'listItem', 'い'),
      list('orderedList', 'listItem', 'う'),
      list('taskList', 'taskItem', 'え', { checked: true }),
    );
    expect(md).toContain('- [x] え');
  });

  it('画像 (幅指定あり・なし)', () => {
    const md = roundTrip(
      p({ type: 'image', attrs: { src: 'images/a.png', alt: '図' } }),
      p({ type: 'image', attrs: { src: 'images/a.png', alt: '図', width: 200 } }),
    );
    expect(md).toContain('![図](images/a.png)');
    expect(md).toContain('width="200"');
  });

  it('危険な HTML は取り込まない', () => {
    const doc = markdownToDoc('<script>alert(1)</script>\n\n<img src="x" onerror="alert(1)">\n\n[a](javascript:alert(1))', schema);
    const json = JSON.stringify(doc.toJSON());
    expect(json).not.toMatch(/alert\(1\)"|onerror|"type":"link"/);
    expect(docToMarkdown(doc)).not.toMatch(/<script|onerror/);
  });
});

describe('.wd ファイル', () => {
  it('本文と参照中の画像だけを zip に入れ、読み戻せる', () => {
    const store = new AssetStore();
    const used = store.add('写真 1.png', 'image/png', new Uint8Array([1, 2, 3]));
    store.add('unused.png', 'image/png', new Uint8Array([4]));
    const bytes = packWd('# 本文\n', [used, 'https://example.com/x.png'], store);
    expect(Object.keys(unzipSync(bytes)).sort()).toEqual([used, 'document.md', 'manifest.json'].sort());

    const other = new AssetStore();
    expect(unpackWd(bytes, other)).toEqual({ markdown: '# 本文\n', settings: {} });
    expect(other.get(used)).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('本文の既定フォントを保存する', () => {
    const store = new AssetStore();
    const bytes = packWd('a\n', [], store, { font: '"Yu Mincho", serif' });
    expect(unpackWd(bytes, store).settings.font).toBe('"Yu Mincho", serif');
  });

  it('同名の別画像は連番、同じ画像は使い回す', () => {
    const store = new AssetStore();
    const a = store.add('a.png', 'image/png', new Uint8Array([1]));
    expect(store.add('a.png', 'image/png', new Uint8Array([1]))).toBe(a);
    expect(store.add('a.png', 'image/png', new Uint8Array([2]))).toBe('images/a-2.png');
  });
});
