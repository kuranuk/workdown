// @vitest-environment jsdom
import type { Node as PMNode } from '@tiptap/pm/model';
import { getSchema } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { asciidocToDoc, docToAsciidoc } from '../src/asciidoc';
import { AssetStore } from '../src/assets';
import { cssValue } from '../src/css';
import { extensions } from '../src/extensions';

const schema = getSchema(extensions());
/** 原文との対応を外し、書き出しを組み立て直させる */
const rebuild = (doc: PMNode) => schema.nodeFromJSON(doc.toJSON());

const text = (t: string, ...marks: object[]) => ({ type: 'text', text: t, ...(marks.length ? { marks } : {}) });
const mark = (type: string, attrs?: object) => ({ type, ...(attrs ? { attrs } : {}) });
const p = (...content: object[]) => ({ type: 'paragraph', content });
const aligned = (textAlign: string, t: string) => ({ type: 'paragraph', attrs: { textAlign }, content: [text(t)] });
const cell = (type: string, t: string, attrs = {}) => ({ type, attrs, content: [p(text(t))] });
const td = (t: string, attrs = {}) => cell('tableCell', t, attrs);
const th = (t: string, attrs = {}) => cell('tableHeader', t, attrs);
const row = (...content: object[]) => ({ type: 'tableRow', content });
const table = (...content: object[]) => ({ type: 'table', content });
const item = (t: string, ...rest: object[]) => ({ type: 'listItem', content: [p(text(t)), ...rest] });
const bullets = (...content: object[]) => ({ type: 'bulletList', content });
const heading = (level: number, t: string) => ({ type: 'heading', attrs: { level }, content: [text(t)] });

async function roundTrip(...content: object[]) {
  const doc = schema.nodeFromJSON({ type: 'doc', content });
  const source = await docToAsciidoc(doc);
  expect((await asciidocToDoc(source, schema)).toJSON()).toEqual(doc.toJSON());
  return source;
}

/** HTML の埋め込みを使わずに書けること */
async function native(...content: object[]) {
  const source = await roundTrip(...content);
  expect(source).not.toContain('++++\n');
  return source;
}

describe('AsciiDoc: 表', () => {
  it('単純な表', async () => {
    const out = await native(table(row(th('品名'), th('a|b')), row(td('りんご'), td('100'))));
    expect(out).toContain('[%header,cols="2*"]\n|===\n|品名 |a&#124;b\n\n|りんご\n|100\n|===');
  });

  it('結合・列幅・塗り', async () => {
    const fill = cssValue('background-color', '#dbe9f7');
    const out = await native(
      table(
        row(th('A', { colwidth: [120] }), th('B', { colwidth: [200] }), th('C', { colwidth: [80] })),
        row(td('縦', { rowspan: 2, colwidth: [120] }), td('横', { colspan: 2, colwidth: [200, 80], backgroundColor: fill })),
        row(td('x', { colwidth: [200] }), td('y', { colwidth: [80] })),
      ),
    );
    expect(out).toContain('cols="120,200,80",widths="120,200,80"');
    expect(out).toContain('.2+|縦\n2+|横');
    expect(out).toContain(`fills="1:1=${fill}"`);
  });

  it('セルの揃え・複数段落・箇条書き・改行・見出し列', async () => {
    const out = await native(
      table(
        row(th('項目'), th('内容')),
        row(th('右'), { type: 'tableCell', content: [aligned('right', '100')] }),
        row(th('複数'), { type: 'tableCell', content: [p(text('一')), p(text('二'), { type: 'hardBreak' }, text('三'))] }),
        row(th('箇条書き'), { type: 'tableCell', content: [bullets(item('あ'), item('い'))] }),
      ),
    );
    expect(out).toContain('h|右\n>|100');
    expect(out).toContain('a|* あ\n* い');
  });

  it('見出し行のない表', async () => {
    await native(table(row(td('a'), td('b'))));
  });

  it('表の中の表は HTML で保持する', async () => {
    const nested = table(row(td('x')));
    const out = await roundTrip(table(row({ type: 'tableCell', content: [nested] })));
    expect(out).toContain('++++\n<div data-wd-raw>');
  });
});

describe('AsciiDoc: 本文', () => {
  it('日本語に隣接する装飾', async () => {
    for (const type of ['bold', 'italic', 'strike', 'underline', 'highlight', 'subscript', 'superscript', 'code']) {
      await native(p(text('これは'), text('「重要」', mark(type)), text('です')));
    }
  });

  it('記法に見える文字', async () => {
    for (const s of [
      '**x** __y__ `z` #h# ~s~ ^p^',
      '. 番号ではない',
      '* 箇条書きではない',
      '== 見出しではない',
      'NOTE: 注記ではない',
      '(C) -- ... -> don\'t {name} <b> &amp; [a] |',
      'https://example.com は文字',
      '// コメントではない',
      'include::x[]',
      '1. a',
      '　全角の字下げ　',
    ]) {
      await native(p(text(s)));
    }
  });

  it('行頭・行末や連続した半角空白があっても HTML にならない', async () => {
    const doc = schema.nodeFromJSON({ type: 'doc', content: [p(text('  入力中の  文 '))] });
    expect(await docToAsciidoc(doc)).toBe('入力中の 文\n');
  });

  it('色・フォント・リンク・画像', async () => {
    const out = await native(
      p(
        text('赤', mark('textStyle', { color: cssValue('color', '#d32f2f') })),
        text('リンク', mark('link', { href: 'https://example.com/a_b' })),
        { type: 'image', attrs: { src: 'images/a.png', alt: '図, 1' } },
        { type: 'image', attrs: { src: 'images/a.png', alt: '図', width: 200 } },
      ),
    );
    expect(out).toContain('image:images/a.png[図,width=200]');
  });

  it('見出し・揃え・区切り・コード・引用', async () => {
    const out = await native(
      heading(1, '一'),
      heading(3, '三'),
      heading(6, '六'),
      aligned('center', '中央'),
      { type: 'paragraph' },
      { type: 'horizontalRule' },
      { type: 'pageBreak' },
      { type: 'codeBlock', attrs: { language: 'mermaid' }, content: [text('graph LR\n  A --> B')] },
      { type: 'codeBlock', content: [text('a\n\n----\nb')] },
      { type: 'blockquote', content: [p(text('引用')), { type: 'blockquote', content: [p(text('二重'))] }] },
      p(text('末尾')),
    );
    expect(out).toContain('== 一');
    expect(out).toContain('[source,mermaid]\n----\ngraph LR');
  });

  it('リスト', async () => {
    const out = await native(
      bullets(item('あ', bullets(item('子'))), item('い', p(text('続きの段落')))),
      bullets(item('別のリスト')),
      { type: 'orderedList', attrs: { start: 3 }, content: [item('三')] },
      { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: true }, content: [p(text('済'))] }] },
      p(text('末尾')),
    );
    expect(out).toContain('* あ\n** 子');
    expect(out).toContain('* [x] 済');
  });

  it('危険な内容は取り込まない', async () => {
    const source = '++++\n<script>alert(1)</script><img src="x" onerror="alert(1)">\n++++\n\nlink:javascript:alert(1)[a]\n\ninclude::/etc/passwd[]';
    const doc = await asciidocToDoc(source, schema);
    // 原文のブロックでは文字として持つだけで、要素やリンクにはしない
    const json = JSON.stringify(doc.toJSON());
    expect(json).not.toMatch(/"type":"(link|image)"|root:/);
  });
});

const note = (kind: string, ...content: object[]) => ({ type: 'admonition', attrs: { kind }, content });
const footnote = (t: string) => ({ type: 'footnote', attrs: { text: t } });

describe('AsciiDoc: 注記・脚注・目次・タイトル', () => {
  it('注記', async () => {
    const out = await native(
      note('note', p(text('一行'))),
      note('warning', p(text('段落1')), bullets(item('項目')), note('tip', p(text('入れ子')), p(text('二')))),
      p(text('末尾')),
    );
    expect(out).toContain('NOTE: 一行');
    expect(out).toContain('[WARNING]\n====\n段落1');
  });

  it('脚注', async () => {
    const out = await native(p(text('本文'), footnote('説明 [1] *記号* https://example.com'), text('続き'), footnote('二つ目')));
    expect(out).toContain('続きfootnote:[二つ目]');
  });

  it('表のタイトル', async () => {
    const out = await native({ type: 'table', attrs: { caption: '売上一覧' }, content: [row(th('a')), row(td('1'))] });
    expect(out).toBe(':table-caption: 表\n\n.売上一覧\n[%header,cols="1*"]\n|===\n|a\n\n|1\n|===\n');
  });

  it('図のタイトル', async () => {
    const figure = { type: 'image', attrs: { src: 'images/a.png', alt: '図', caption: '構成図', width: 200 } };
    const out = await native(p(figure), { type: 'paragraph', attrs: { textAlign: 'center' }, content: [figure] });
    expect(out).toContain('.構成図\nimage::images/a.png[図,width=200]');
    expect(out).toContain('.構成図\n[.text-center]\nimage::');
  });

  it('本文の中にある、タイトル付きの画像は HTML で保持する', async () => {
    const out = await roundTrip(p(text('前'), { type: 'image', attrs: { src: 'images/a.png', alt: '図', caption: 't' } }));
    expect(out).toContain('data-caption="t"');
  });

  it('目次', async () => {
    const out = await native(heading(1, '一'), { type: 'toc' }, heading(2, '二'), p(text('x')));
    expect(out).toContain(':toc: macro\n:toc-title: 目次\n:toclevels: 3\n\n== 一\n\ntoc::[]');
    await native({ type: 'toc' }, p(text('見出しのない文書')));
  });
});

describe('AsciiDoc: 対応していない記法', () => {
  const cases = {
    著者: '= 文書\n著者名 <a@example.com>\nv1.0, 2026-01-01',
    目次指定: '= T\n:toc:\n:sectnums:',
    属性: ':product: Workdown',
    属性の参照: '{product} です',
    コメント: '// 行コメント\n本文',
    ブロックコメント: '////\n\nコメント\n\n////',
    式の条件: 'ifeval::[1 > 0]\n\n本文\n\nendif::[]',
    一行の条件: 'ifdef::env-github[GitHubのみ]',
    取り込み: 'include::part.adoc[]',
    質問形式: '[qanda]\n質問:: 回答',
    例: '====\n例\n====',
    サイドバー: '.補足\n****\n内容\n****',
    整形済み: '....\nliteral\n....',
    詩: '[verse, 作者]\n____\n詩の行\n____',
    引用の出典: '[quote, 作者]\n____\n引用\n____',
    コード注釈: '[source,js]\n----\nlet a; // <1>\n----\n<1> 説明',
    ファイル名: '.main.js\n[source,js,linenums]\n----\nlet a;\n----',
    数式: 'stem:[x^2]',
    図: '[mermaid]\n----\ngraph LR\n----',
    表の指定: '[cols="1,3",frame=none]\n|===\n|a |b\n|===',
    役割: '[.big]##大##',
    ID: '[#my-id]\n段落',
    相互参照: '<<intro,はじめに>>',
    アンカー: '[[intro]]\n== はじめに',
    脚注の再利用: '本文footnote:disclaimer[内容]',
    リストの指定: '[square]\n* a',
    動画: 'video::a.mp4[]',
    閉じていない区切り: '----\n書きかけ',
  };

  it.each(Object.entries(cases))('%s を原文のまま保つ', async (_name, source) => {
    const doc = await asciidocToDoc(source, schema);
    expect(await docToAsciidoc(doc)).toBe(source);
  });

  it('前後を編集できる内容にしても、原文は変わらない', async () => {
    const source = '== 見出し\n\n本文です。\n\n// メモ\n\n* a\n* b\n\n[qanda]\n質問:: 回答\n';
    const doc = await asciidocToDoc(source, schema);
    expect(doc.content.content.map((n) => n.type.name)).toEqual(['heading', 'paragraph', 'asciidoc', 'bulletList', 'asciidoc']);
    expect(await docToAsciidoc(doc)).toBe(source);
  });

  it('手書きでも対応している記法は、画面で編集できる', async () => {
    const doc = await asciidocToDoc("== A\n*太字* と _斜体_ です。\n\nIt's (C)\n\n* 一\n\n* 二\n\n[NOTE]\n====\n注\n====", schema);
    expect(doc.content.content.map((n) => n.type.name)).not.toContain('asciidoc');
  });

  it('題名と属性のある文書に目次を足しても、題名が先頭に残る', async () => {
    const doc = await asciidocToDoc('= 文書\n著者\n\n本文', schema);
    const next = doc.copy(doc.content.addToEnd(schema.nodes.toc.create()));
    const out = await docToAsciidoc(next);
    expect(out.startsWith('= 文書\n著者\n:toc: macro\n')).toBe(true);
    expect(await docToAsciidoc(await asciidocToDoc(out, schema))).toBe(out);
  });
});

describe('AsciiDoc: 画像・用語・条件', () => {
  const types = async (source: string) => (await asciidocToDoc(source, schema)).content.content.map((n) => n.type.name);
  const unchanged = async (source: string) =>
    expect(await docToAsciidoc(await asciidocToDoc(source, schema))).toBe(source);

  it('画像だけの行はブロックの画像で、高さと位置を保つ', async () => {
    const doc = await asciidocToDoc('image::images/a.png[図,300,200,align=center]', schema);
    const paragraph = doc.firstChild!;
    expect(paragraph.attrs.textAlign).toBe('center');
    expect(paragraph.firstChild!.attrs).toMatchObject({ width: 300, height: 200 });
    expect(await docToAsciidoc(rebuild(doc))).toBe('[.text-center]\nimage::images/a.png[図,width=300,height=200]\n');
    expect(await types('image:images/a.png[図]')).toEqual(['paragraph']);
  });

  it('用語', async () => {
    const source = '用語:: 説明\nAPI:: 接続の窓口\n+\n二段落目\n* 項目\n別名::\nもう一つの名前:: 共通の説明';
    expect(await types(source)).toEqual(['descriptionList']);
    const out = await docToAsciidoc(rebuild(await asciidocToDoc(source, schema)));
    expect(out).toContain('API:: 接続の窓口\n+\n二段落目');
    expect(out).toContain('別名::\nもう一つの名前:: 共通の説明');
    expect((await asciidocToDoc(out, schema)).toJSON()).toEqual((await asciidocToDoc(source, schema)).toJSON());
  });

  it('入れ子の用語と記号を含む用語', async () => {
    const term = (t: string, ...rest: object[]) => ({
      type: 'descriptionItem',
      content: [
        { type: 'descriptionTerm', content: [text(t)] },
        { type: 'descriptionDetails', content: [p(text('説明')), ...rest] },
      ],
    });
    await native({ type: 'descriptionList', content: [term('a::b', { type: 'descriptionList', content: [term('子')] })] });
  });

  it.each([
    'ifdef::env-github[]\n\nGitHubのみ\n\nendif::[]',
    'ifndef::env-github[]\n== 見出し\n\n本文\nendif::[]',
    'ifdef::a[]\n\nifdef::b[]\n\n両方\n\nendif::[]\n\n用語:: 説明\n\nendif::[]',
    'ifdef::env-github[]\n:tip-caption: T\nendif::[]',
  ])('条件の中身を保つ: %s', async (source) => {
    expect(await types(source)).toEqual(['conditional']);
    await unchanged(source);
  });

  it('条件の中身は画面で編集できる', async () => {
    const doc = await asciidocToDoc('ifdef::env-github[]\n\nGitHubのみ\n\nendif::[]', schema);
    expect(doc.firstChild!.firstChild!.type.name).toBe('paragraph');
    expect(doc.firstChild!.attrs).toMatchObject({ directive: 'ifdef', target: 'env-github' });
  });
});

describe('AsciiDoc: 編集していない部分は原文のまま', () => {
  const source = [
    '// 先頭のメモ',
    '= 題名',
    '',
    '',
    '== 見出し',
    '*太字* と _斜体_ と https://example.com[リンク]',
    '折り返した行',
    '',
    '',
    '[WARNING]',
    '====',
    '危険',
    '====',
    '',
    '- 一',
    '- 二',
    '',
    '.表',
    '|===',
    '| a | b',
    '|===',
    '',
    'ifdef::x[]',
    '* 条件内',
    'endif::x[]',
    '',
    '末尾  ',
    '',
  ].join('\n');

  it.each([
    ['そのまま', source],
    ['CRLF', source.replace(/\n/g, '\r\n')],
    ['末尾の改行なし', source.trimEnd()],
    ['このアプリの属性行', ':toc: macro\n:toc-title: 目次\n:toclevels: 3\n\ntoc::[]\n\n本文\n'],
    ['先頭の空行', '\n\n本文\n'],
    ['属性だけの行', '本文\n\n[.lead]\n'],
  ])('%s', async (_name, text) => {
    expect(await docToAsciidoc(await asciidocToDoc(text, schema))).toBe(text);
  });

  it('編集した段落だけが書き換わる', async () => {
    const doc = await asciidocToDoc(source, schema);
    const index = doc.content.content.findIndex((n) => n.textContent === '末尾');
    const edited = doc.content.replaceChild(index, schema.nodes.paragraph.create(null, schema.text('直した')));
    expect(await docToAsciidoc(doc.copy(edited))).toBe(source.replace('末尾  ', '直した'));
  });
});

describe('画像の管理', () => {
  it('同名の別画像は連番、同じ画像は使い回す', () => {
    const store = new AssetStore();
    const a = store.add('a.png', 'image/png', new Uint8Array([1]));
    expect(store.add('a.png', 'image/png', new Uint8Array([1]))).toBe(a);
    expect(store.add('a.png', 'image/png', new Uint8Array([2]))).toBe('images/a-2.png');
  });
});
