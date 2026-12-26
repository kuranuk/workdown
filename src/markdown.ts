/**
 * 文書 <-> Markdown の変換。
 * Markdown で表せるものは Markdown で、表せないもの (セル結合・文字色・中央揃えなど) は
 * Markdown 内の HTML で書き出す。書き出した結果は読み戻して一致を確認する。
 */
import MarkdownIt from 'markdown-it';
import { MarkdownSerializer, type MarkdownSerializerState } from 'prosemirror-markdown';
import { DOMParser as PMDOMParser, DOMSerializer, Fragment, type Node as PMNode, type Schema } from '@tiptap/pm/model';
import { applyTableComments, canonicalize, markdownColumns, tableComment } from './tables';

const md = new MarkdownIt({ html: true });

export function markdownToDoc(source: string, schema: Schema): PMNode {
  // DOMParser で作る文書はスクリプトを実行せず、画像も読み込まない
  // <body> を明示しないと、先頭のコメントが body の外に出てしまう
  const body = new DOMParser().parseFromString(`<body>${md.render(source)}`, 'text/html').body;
  normalize(body);
  return canonicalize(PMDOMParser.fromSchema(schema).parse(body));
}

/** markdown-it の出力を TipTap の HTML 表現に合わせる */
function normalize(body: HTMLElement) {
  applyTableComments(body);
  body.querySelectorAll('pre > code').forEach((code) => {
    // コードブロック末尾の改行は markdown-it が足したもの
    const last = code.lastChild;
    if (last?.nodeType === 3) last.textContent = last.textContent!.replace(/\n$/, '');
  });
  body.querySelectorAll('br').forEach((br) => {
    const next = br.nextSibling;
    if (next?.nodeType === 3) next.textContent = next.textContent!.replace(/^\n/, '');
  });
  body.querySelectorAll('ul').forEach((ul) => {
    const items = Array.from(ul.children);
    const heads = items.map((li) => {
      let node: ChildNode | null = li.firstChild;
      while (node?.nodeType === 3 && !node.textContent!.trim()) node = node.nextSibling;
      if (node?.nodeName === 'P') node = node.firstChild;
      return node?.nodeType === 3 && /^\[[ xX]\](\s|$)/.test(node.textContent!) ? node : null;
    });
    if (!items.length || heads.some((h) => !h)) return;
    ul.setAttribute('data-type', 'taskList');
    items.forEach((li, i) => {
      const text = heads[i]!;
      li.setAttribute('data-type', 'taskItem');
      li.setAttribute('data-checked', String(/^\[[xX]\]/.test(text.textContent!)));
      text.textContent = text.textContent!.replace(/^\[[ xX]\]\s?/, '');
    });
  });
  // GFM の表の列揃えは段落の揃えとして取り込む
  body.querySelectorAll<HTMLElement>('th[style*="text-align"], td[style*="text-align"]').forEach((cell) => {
    if (cell.querySelector('p')) return;
    const p = cell.ownerDocument.createElement('p');
    p.style.textAlign = cell.style.textAlign;
    p.append(...Array.from(cell.childNodes));
    cell.append(p);
    cell.style.textAlign = '';
  });
}

function toHtml(node: PMNode): string {
  // 表示中の文書で作ると <img> が読み込まれるので、切り離した文書で組み立てる
  const inert = document.implementation.createHTMLDocument('');
  const box = inert.createElement('div');
  box.append(DOMSerializer.fromSchema(node.type.schema).serializeNode(node, { document: inert }));
  // 列幅はセルの colwidth 属性にあるので、表示用の指定は省く
  box.querySelectorAll('colgroup').forEach((el) => el.remove());
  box.querySelectorAll('table').forEach((el) => {
    el.getAttribute('style'); // Chrome は読み出すまで属性を消せないことがある
    el.removeAttribute('style');
  });
  // 空行があると Markdown の HTML ブロックが途切れるので、本文中の改行は実体参照にする
  const html = box.innerHTML.replace(/\n/g, '&#10;');
  // 表は差分が行単位で出るように、行とセルごとに改行する
  return html.replace(/<(?:table|tbody|tr)\b[^>]*>|<\/(?:td|th|tr|tbody)>/g, '$&\n').replace(/\n$/, '');
}

const htmlBlock = (state: MarkdownSerializerState, node: PMNode) => {
  state.write();
  state.text(toHtml(node), false);
  state.closeBlock(node);
};

const aligned = (node: PMNode) => node.attrs.textAlign && node.attrs.textAlign !== 'left';

const escapeHtml = (text: string) => text.replace(/&(?=#?\w+;)/g, '&amp;').replace(/<(?=[a-zA-Z/!?])/g, '&lt;');

const wrap = (tag: string) => ({ open: `<${tag}>`, close: `</${tag}>`, mixable: true });
const attr = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

type Specs = ConstructorParameters<typeof MarkdownSerializer>;

const nodes: Specs[0] = {
    paragraph(state, node) {
      if (aligned(node) || !node.childCount) return htmlBlock(state, node);
      state.renderInline(node);
      state.closeBlock(node);
    },
    heading(state, node) {
      if (aligned(node)) return htmlBlock(state, node);
      state.write('#'.repeat(node.attrs.level) + ' ');
      state.renderInline(node, false);
      state.closeBlock(node);
    },
    text(state, node) {
      state.text(escapeHtml(node.text!));
    },
    blockquote(state, node) {
      state.wrapBlock('> ', null, node, () => state.renderContent(node));
    },
    codeBlock(state, node) {
      const ticks = node.textContent.match(/`{3,}/g);
      const fence = ticks ? ticks.sort().slice(-1)[0] + '`' : '```';
      state.write(fence + (node.attrs.language || '') + '\n');
      state.text(node.textContent, false);
      state.write('\n');
      state.write(fence);
      state.closeBlock(node);
    },
    horizontalRule(state, node) {
      state.write('---');
      state.closeBlock(node);
    },
    pageBreak: htmlBlock,
    bulletList(state, node) {
      state.renderList(node, '  ', () => '- ');
    },
    orderedList(state, node) {
      const start: number = node.attrs.start ?? 1;
      const width = String(start + node.childCount - 1).length;
      state.renderList(node, ' '.repeat(width + 2), (i) => `${start + i}. `);
    },
    taskList(state, node) {
      state.renderList(node, '  ', () => '- ');
    },
    listItem(state, node) {
      state.renderContent(node);
    },
    taskItem(state, node) {
      state.write(node.attrs.checked ? '[x] ' : '[ ] ');
      state.renderContent(node);
    },
    hardBreak(state) {
      state.write('\\\n');
    },
    image(state, node) {
      const { src, alt, title, width } = node.attrs;
      if (width) {
        const t = title ? ` title="${attr(title)}"` : '';
        state.write(`<img src="${attr(src)}" alt="${attr(alt ?? '')}"${t} width="${width}">`);
        return;
      }
      const t = title ? ` "${title.replace(/"/g, '\\"')}"` : '';
      state.write(`![${state.esc(alt ?? '')}](${src.replace(/[() ]/g, (c: string) => encodeURIComponent(c).replace('(', '%28').replace(')', '%29'))}${t})`);
    },
    table(state, node) {
      const align = markdownColumns(node);
      if (!align) return htmlBlock(state, node);
      const comment = tableComment(node);
      if (comment) {
        state.write(comment);
        state.ensureNewLine();
      }
      node.forEach((row, _o, r) => {
        const cells: string[] = [];
        row.forEach((cell) => {
          // セル1つ分をいったん出力に書いてから切り出す
          const s = state as unknown as { out: string };
          state.write();
          const from = s.out.length;
          state.renderInline(cell.firstChild!, false);
          // セル内の改行は表の行を分けられないので <br> にする
          const delim = (state as unknown as { delim: string }).delim;
          cells.push(s.out.slice(from).split(`\\\n${delim}`).join('<br>').replace(/\|/g, '\\|'));
          s.out = s.out.slice(0, from);
        });
        state.write(`| ${cells.join(' | ')} |`);
        state.ensureNewLine();
        if (r === 0) {
          const rule = align.map((a) => (a === 'center' ? ':---:' : a === 'right' ? '---:' : '---'));
          state.write(`| ${rule.join(' | ')} |`);
          state.ensureNewLine();
        }
      });
      state.closeBlock(node);
    },
};

const marks: Specs[1] = {
    bold: { open: '**', close: '**', mixable: true, expelEnclosingWhitespace: true },
    italic: { open: '*', close: '*', mixable: true, expelEnclosingWhitespace: true },
    strike: { open: '~~', close: '~~', mixable: true, expelEnclosingWhitespace: true },
    underline: wrap('u'),
    subscript: wrap('sub'),
    superscript: wrap('sup'),
    highlight: {
      open: (_s, mark) =>
        mark.attrs.color ? `<mark data-color="${attr(mark.attrs.color)}" style="background-color: ${attr(mark.attrs.color)}">` : '<mark>',
      close: '</mark>',
      mixable: true,
    },
    textStyle: {
      open: (_s, mark) => {
        const { color, fontSize, fontFamily } = mark.attrs;
        const css = [
          color && `color: ${color}`,
          fontSize && `font-size: ${fontSize}`,
          fontFamily && `font-family: ${fontFamily}`,
        ].filter(Boolean);
        return `<span style="${attr(css.join('; '))}">`;
      },
      close: '</span>',
      mixable: true,
    },
    link: {
      open: '[',
      close: (_s, mark) => {
        const title = mark.attrs.title ? ` "${mark.attrs.title.replace(/"/g, '\\"')}"` : '';
        return `](${mark.attrs.href.replace(/[()"]/g, '\\$&').replace(/ /g, '%20')}${title})`;
      },
    },
    code: {
      open: (_s, _m, parent, index) => ticksFor(parent.child(index), -1),
      close: (_s, _m, parent, index) => ticksFor(parent.child(index - 1), 1),
      escape: false,
    },
  }

function ticksFor(node: PMNode, side: number) {
  const runs = node.text?.match(/`+/g) ?? [];
  const len = runs.reduce((n, r) => Math.max(n, r.length), 0);
  if (!len) return '`';
  const ticks = '`'.repeat(len + 1);
  return side < 0 ? `${ticks} ` : ` ${ticks}`;
}

const serializer = new MarkdownSerializer(nodes, marks);

// 日本語に隣接した **太字** などは Markdown の規則で認識されないため、タグで書く版
const tagSerializer = new MarkdownSerializer(nodes, {
  ...marks,
  bold: wrap('strong'),
  italic: wrap('em'),
  strike: wrap('s'),
});

const options = { tightLists: true };

const sameContent = (source: string, doc: PMNode) => markdownToDoc(source, doc.type.schema).content.eq(doc.content);

/** 表などの後ろにエディタが自動で置く空の段落は保存しない (開くと再び置かれる) */
function withoutTrailingParagraph(doc: PMNode): PMNode {
  const last = doc.lastChild!;
  const automatic =
    doc.childCount > 1 &&
    last.type.name === 'paragraph' &&
    !last.childCount &&
    !last.attrs.textAlign &&
    doc.child(doc.childCount - 2).type.name !== 'paragraph';
  return automatic ? doc.copy(doc.content.cut(0, doc.content.size - last.nodeSize)) : doc;
}

export function docToMarkdown(source: PMNode): string {
  const doc = withoutTrailingParagraph(canonicalize(source));
  const { schema } = doc.type;
  const blocks: string[] = [];
  let previous = '';
  doc.forEach((block) => {
    const single = schema.topNodeType.create(null, Fragment.from(block));
    let out = serializer.serialize(single, options);
    if (!sameContent(out, single)) out = tagSerializer.serialize(single, options);
    // それでも正しく読み戻せないブロックは HTML にする
    if (!sameContent(out, single)) out = toHtml(block);
    // 同じ種類のリストが続くと1つに結合されるので区切る
    if (block.type.name === previous && previous.endsWith('List')) blocks.push('<!-- -->');
    previous = block.type.name;
    blocks.push(out.replace(/\n+$/, ''));
  });
  const result = blocks.join('\n\n') + '\n';
  if (sameContent(result, doc)) return result;
  const html: string[] = [];
  doc.forEach((block) => html.push(toHtml(block)));
  return html.join('\n\n') + '\n';
}
