/**
 * 文書 <-> AsciiDoc の変換。
 * 書き出した結果は読み戻して照合し、記法で正しく表せないブロックだけを HTML の埋め込みにする。
 */
import { Html5Converter, load, LoggerManager, NullLogger, type AbstractBlock } from '@asciidoctor/core';
import { DOMSerializer, Fragment, type Mark, type Node as PMNode, type Schema } from '@tiptap/pm/model';
import { parseBody, toDoc, toTaskList } from './html';
import { canonicalize, columnWidths } from './tables';
import { TOC_LEVELS } from './word';

// 書き方を試して照合するため、途中の警告は出さない
LoggerManager.setLogger(new NullLogger());

// 目次は中身を作らず、置かれた位置だけを受け取る
(Html5Converter.prototype as unknown as { convert_toc: () => Promise<string> }).convert_toc = async () =>
  '<div data-toc></div>';

// ---- 読み込み ----

export async function asciidocToDoc(source: string, schema: Schema): Promise<PMNode> {
  // secure: include:: などで外部のファイルを読ませない
  const document = await load(source, {
    safe: 'secure',
    // 番号が見出しやタイトルの文字として取り込まれないようにする
    attributes: { showtitle: '', 'sectids!': '', 'sectnums!': '', 'table-caption!': '', 'figure-caption!': '' },
  });

  // 列幅と塗りは表の独自属性にあるので、HTML の表と対応がつくように目印をつける
  const tables = document.findBy({ context: 'table', traverseDocuments: true }) as AbstractBlock[];
  const formats = tables.map((table, i) => {
    table.addRole(`wd-table-${i}`);
    return { widths: table.getAttribute('widths'), fills: table.getAttribute('fills') };
  });

  const body = parseBody(await document.convert());
  normalize(body);
  // :toc: (位置指定なし) の目次は先頭に置く
  const placement = document.getAttribute('toc-placement');
  if (document.hasAttribute('toc') && placement !== 'macro' && placement !== 'preamble') {
    body.querySelector('#toc')?.remove();
    body.prepend(body.ownerDocument.createElement('div'));
    body.firstElementChild!.setAttribute('data-toc', '');
  }
  formats.forEach(({ widths, fills }, i) => {
    const table = body.querySelector<HTMLTableElement>(`table.wd-table-${i}`);
    if (table) applyFormat(table, String(widths ?? ''), String(fills ?? ''));
  });
  return toDoc(body, schema);
}

function applyFormat(table: HTMLTableElement, widths: string, fills: string) {
  const columns = widths.split(',').map(Number);
  const colors = new Map(fills.split(';').map((f) => f.split('=') as [string, string]));
  const used: boolean[][] = [];
  Array.from(table.rows).forEach((row, r) => {
    let column = 0;
    Array.from(row.cells).forEach((cell, c) => {
      while (used[r]?.[column]) column++;
      for (let y = 0; y < cell.rowSpan; y++) {
        for (let x = 0; x < cell.colSpan; x++) (used[r + y] ??= [])[column + x] = true;
      }
      const own = Array.from({ length: cell.colSpan }, (_, x) => columns[column + x] || 0);
      if (widths && own.some(Boolean)) cell.setAttribute('colwidth', own.join(','));
      const color = colors.get(`${r}:${c}`);
      if (color) cell.setAttribute('style', `background-color: ${color}`);
      column += cell.colSpan;
    });
  });
}

const ALIGNS = ['center', 'right', 'justify'];

/** Asciidoctor の出力を TipTap の HTML 表現に合わせる */
function normalize(body: HTMLElement) {
  const doc = body.ownerDocument;
  // HTML として埋め込んだ部分には手を加えない
  const all = <T extends Element = HTMLElement>(selector: string) =>
    Array.from(body.querySelectorAll<T & Element>(selector)).filter((el) => !el.closest('[data-wd-raw]'));
  const rename = (el: Element, tag: string) => {
    const next = doc.createElement(tag);
    next.append(...Array.from(el.childNodes));
    for (const a of Array.from(el.attributes)) next.setAttribute(a.name, a.value);
    el.replaceWith(next);
    return next;
  };

  all('div.admonitionblock').forEach((block) => {
    const content = block.querySelector('td.content')!;
    const box = doc.createElement('div');
    box.setAttribute('data-admonition', block.classList[1]);
    if (content.querySelector(':scope > div')) box.append(...Array.from(content.childNodes));
    else {
      const p = doc.createElement('p');
      p.append(...Array.from(content.childNodes));
      p.innerHTML = p.innerHTML.trim();
      box.append(p);
    }
    block.replaceWith(box);
  });
  all('sup.footnote, sup.footnoteref').forEach((sup) => {
    const id = sup.querySelector('a.footnote')?.getAttribute('href')?.slice(1);
    const definition = id ? body.querySelector(`[id="${id}"]`)?.cloneNode(true) as Element | undefined : undefined;
    if (!definition) return;
    definition.querySelector('a')?.remove();
    const note = doc.createElement('span');
    note.setAttribute('data-footnote', definition.textContent!.replace(/^\s*\.\s*/, '').trim());
    sup.replaceWith(note);
  });
  all('#footnotes').forEach((el) => el.remove());
  all('table.tableblock > caption.title').forEach((caption) => {
    caption.parentElement!.setAttribute('data-caption', caption.textContent!.trim());
    caption.remove();
  });
  all('div.imageblock').forEach((block) => {
    const img = block.querySelector('img');
    if (!img) return;
    const title = block.querySelector(':scope > div.title')?.textContent!.trim();
    if (title) img.setAttribute('data-caption', title);
    const align = ALIGNS.find((a) => block.classList.contains(`text-${a}`));
    const p = doc.createElement('p');
    if (align) p.style.textAlign = align;
    p.append(img);
    block.replaceWith(p);
  });
  all('div.paragraph').forEach((div) => {
    const align = ALIGNS.find((a) => div.classList.contains(`text-${a}`));
    const p = div.querySelector('p');
    if (align && p) p.style.textAlign = align;
  });
  all('ul.checklist').forEach((ul) => toTaskList(ul, /^[\u2713\u274f]\s?/, /^\u2713/));
  all('div.page-break').forEach((div) => div.setAttribute('data-page-break', ''));
  all('span.underline').forEach((el) => rename(el, 'u'));
  all('span.line-through').forEach((el) => rename(el, 's'));
  all('colgroup').forEach((el) => el.remove());
  all<HTMLTableCellElement>('th.tableblock, td.tableblock').forEach((cell) => {
    // 見出し行のセルは段落に包まれていない
    if (!cell.querySelector(':scope > p, :scope > div')) {
      const p = doc.createElement('p');
      p.append(...Array.from(cell.childNodes));
      cell.append(p);
    }
    const align = ALIGNS.find((a) => cell.classList.contains(`halign-${a}`));
    if (align) cell.querySelectorAll<HTMLElement>(':scope > p').forEach((p) => (p.style.textAlign = align));
  });
  // h2 が「見出し 1」。見出し 6 は class で区別し、文書タイトル (= ) は見出し 1 にする
  all('h2, h3, h4, h5, h6').forEach((heading) => {
    const level = heading.classList.contains('h6') ? 6 : Number(heading.tagName[1]) - 1;
    const next = rename(heading, `h${level}`) as HTMLElement;
    const align = ALIGNS.find((a) => next.classList.contains(`text-${a}`));
    if (align) next.style.textAlign = align;
  });
}

// ---- 書き出し ----

/** 記号の逃がし方。0: そのまま、1: 記法と解釈される箇所、2: 記号すべて */
type Level = 0 | 1 | 2;

interface Context {
  level: Level;
  /** 引用や表セルなど、入れ子の中か */
  nested: boolean;
  admonitions: number;
  lists: { bullet: number; ordered: number };
  quotes: number;
}

/** 記法で表せない内容 */
class Unsupported extends Error {}

const entity = (s: string) => Array.from(s, (c) => `&#${c.codePointAt(0)};`).join('');

function escapeText(text: string, level: Level, lineStart: boolean): string {
  if (level === 0) return text;
  if (level === 2) return text.replace(/[!-/:-@[-`{-~]|^\s|\s$/g, entity);
  let out = text.replace(/[*_`#~^{}[\]|<>\\+&']|--|\.\.\.|->|=>|<-|<=|::|:\/\/|\((?:C|R|TM)\)|^\s|\s$/g, entity);
  if (lineStart) out = out.replace(/^([.=\-/:]|\d+(?=\.)|[A-Z]+(?=:))/, entity);
  return out;
}

const MARK_ORDER = ['link', 'textStyle', 'highlight', 'underline', 'strike', 'bold', 'italic', 'subscript', 'superscript', 'code'];
const attr = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const html = (tag: string) => `+++${tag}+++`;

function markSyntax(mark: Mark): [string, string] {
  const { attrs } = mark;
  switch (mark.type.name) {
    case 'bold':
      return ['**', '**'];
    case 'italic':
      return ['__', '__'];
    case 'code':
      return ['``++', '++``'];
    case 'strike':
      return ['[.line-through]##', '##'];
    case 'underline':
      return ['[.underline]##', '##'];
    case 'subscript':
      return ['~', '~'];
    case 'superscript':
      return ['^', '^'];
    case 'link':
      if (attrs.title || /\+\+|\]/.test(attrs.href)) throw new Unsupported();
      return [`link:++${attrs.href}++[`, ']'];
    case 'highlight':
      if (!attrs.color) return ['##', '##'];
      return [html(`<mark data-color="${attr(attrs.color)}" style="background-color: ${attr(attrs.color)}">`), html('</mark>')];
    case 'textStyle': {
      const css = [
        attrs.color && `color: ${attrs.color}`,
        attrs.fontSize && `font-size: ${attrs.fontSize}`,
        attrs.fontFamily && `font-family: ${attrs.fontFamily}`,
      ].filter(Boolean);
      return [html(`<span style="${attr(css.join('; '))}">`), html('</span>')];
    }
    default:
      throw new Unsupported();
  }
}

function image(node: PMNode): string {
  const { src, alt, title, width } = node.attrs;
  const quote = (v: string) => (/[,"'=\]]/.test(v) ? `"${v.replace(/"/g, '\\"')}"` : v);
  const attrs = [quote(alt ?? '')];
  if (node.attrs.caption) throw new Unsupported(); // タイトルは画像だけの段落でのみ書ける
  if (width) attrs.push(`width=${width}`);
  if (title) attrs.push(`title="${title.replace(/"/g, '\\"')}"`);
  return `image:${src.replace(/[ [\]]/g, (c: string) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}[${attrs.join(',')}]`;
}

function inline(node: PMNode, level: Level): string {
  let out = '';
  let open: { mark: Mark; close: string }[] = [];
  const closeTo = (n: number) => {
    while (open.length > n) out += open.pop()!.close;
  };
  node.forEach((child) => {
    const marks = [...child.marks].sort((a, b) => MARK_ORDER.indexOf(a.type.name) - MARK_ORDER.indexOf(b.type.name));
    let same = 0;
    while (same < open.length && same < marks.length && open[same].mark.eq(marks[same])) same++;
    closeTo(same);
    for (const mark of marks.slice(same)) {
      const [start, close] = markSyntax(mark);
      out += start;
      open.push({ mark, close });
    }
    if (child.type.name === 'hardBreak') out += out ? ' +\n' : '{empty} +\n';
    else if (child.type.name === 'image') out += image(child);
    else if (child.type.name === 'footnote') {
      const text = escapeText(child.attrs.text.replace(/\s*\n\s*/g, ' '), level, false);
      out += `footnote:[${text.replace(/\]/g, '&#93;')}]`;
    }
    else if (child.marks.some((m) => m.type.name === 'code')) {
      if (child.text!.includes('++')) throw new Unsupported();
      out += child.text!;
    } else out += escapeText(child.text!, level, out === '' || out.endsWith('\n'));
  });
  closeTo(0);
  return out;
}

const isList = (node: PMNode) => node.type.name.endsWith('List');

/** ブロックの並び。続けて書くと1つにまとまるリストは区切る */
function blocks(parent: PMNode, context: Context): string {
  const out: string[] = [];
  let previous: PMNode | undefined;
  parent.forEach((child) => {
    if (previous && isList(previous) && isList(child)) out.push('//-');
    out.push(block(child, context));
    previous = child;
  });
  return out.join('\n\n');
}

function block(node: PMNode, context: Context): string {
  const align = node.attrs.textAlign;
  switch (node.type.name) {
    case 'paragraph': {
      const only = node.childCount === 1 ? node.firstChild! : null;
      if (only?.type.name === 'image' && only.attrs.caption && !only.marks.length) {
        const caption = escapeText(only.attrs.caption, context.level, true);
        const plain = only.type.create({ ...only.attrs, caption: null });
        return `.${caption}\n${align ? `[.text-${align}]\n` : ''}${image(plain).replace('image:', 'image::')}`;
      }
      const text = inline(node, context.level) || '{empty}';
      return align ? `[.text-${align}]\n${text}` : text;
    }
    case 'heading': {
      const { level } = node.attrs;
      const roles = [level === 6 && 'h6', align && `text-${align}`].filter(Boolean).map((r) => `.${r}`).join('');
      // 章として扱えない場所では discrete (独立した見出し) にする
      const style = roles || context.nested || level === 6 ? `[discrete${roles}]\n` : '';
      return `${style}${'='.repeat(Math.min(level + 1, 6))} ${inline(node, context.level)}`;
    }
    case 'blockquote': {
      const fence = '_'.repeat(4 + context.quotes);
      const inner = blocks(node, { ...context, nested: true, quotes: context.quotes + 1 });
      return `[quote]\n${fence}\n${inner}\n${fence}`;
    }
    case 'codeBlock': {
      const text = node.textContent;
      let fence = '----';
      while (text.split('\n').includes(fence)) fence += '-';
      const lang = node.attrs.language;
      if (lang && /[,\]\s]/.test(lang)) throw new Unsupported();
      return `${lang ? `[source,${lang}]\n` : ''}${fence}\n${text}\n${fence}`;
    }
    case 'admonition': {
      const label = node.attrs.kind.toUpperCase();
      const first = node.firstChild!;
      if (node.childCount === 1 && first.type.name === 'paragraph' && first.childCount && !first.attrs.textAlign) {
        return `${label}: ${inline(first, context.level)}`;
      }
      const fence = '='.repeat(4 + context.admonitions);
      const inner = blocks(node, { ...context, nested: true, admonitions: context.admonitions + 1 });
      return `[${label}]\n${fence}\n${inner}\n${fence}`;
    }
    case 'toc':
      return 'toc::[]';
    case 'horizontalRule':
      return "'''";
    case 'pageBreak':
      return '<<<';
    case 'bulletList':
    case 'orderedList':
    case 'taskList':
      return list(node, context);
    case 'table':
      return table(node, context);
    default:
      throw new Unsupported();
  }
}

function list(node: PMNode, context: Context): string {
  const kind = node.type.name === 'orderedList' ? 'ordered' : 'bullet';
  const depth = context.lists[kind] + 1;
  const marker = (kind === 'ordered' ? '.' : '*').repeat(depth);
  const inner: Context = { ...context, nested: true, lists: { ...context.lists, [kind]: depth } };
  const items: string[] = [];
  node.forEach((item) => {
    const first = item.firstChild!;
    if (first.type.name !== 'paragraph' || first.attrs.textAlign) throw new Unsupported();
    const check = node.type.name === 'taskList' ? (item.attrs.checked ? '[x] ' : '[ ] ') : '';
    let out = `${marker} ${check}${inline(first, context.level) || '{empty}'}`;
    item.forEach((child, _o, i) => {
      if (i === 0) return;
      out += isList(child) ? `\n${block(child, inner)}` : `\n+\n${block(child, inner)}`;
    });
    items.push(out);
  });
  const start = node.attrs.start ?? 1;
  return (start !== 1 ? `[start=${start}]\n` : '') + items.join('\n');
}

function table(node: PMNode, context: Context): string {
  if (context.nested) throw new Unsupported();
  const inner: Context = { ...context, nested: true };
  const widths = columnWidths(node);
  const fills: string[] = [];
  const paragraphs = (cell: PMNode) => {
    const list: PMNode[] = [];
    cell.forEach((child) => list.push(child));
    const [first] = list;
    const align = first.attrs.textAlign ?? null;
    const plain = list.every(
      (p) => p.type.name === 'paragraph' && p.childCount && (p.attrs.textAlign ?? null) === align && align !== 'justify',
    );
    return plain || (list.length === 1 && first.type.name === 'paragraph' && !first.childCount && !align)
      ? { list, align }
      : null;
  };

  const headerRow = Array.from({ length: node.firstChild!.childCount }, (_, i) => node.firstChild!.child(i)).every(
    (c) => c.type.name === 'tableHeader' && c.attrs.rowspan === 1 && c.childCount === 1 && !!paragraphs(c),
  );

  const rows: string[] = [];
  node.forEach((row, _o, r) => {
    const cells: string[] = [];
    row.forEach((cell, _p, c) => {
      const { colspan, rowspan, backgroundColor } = cell.attrs;
      if (backgroundColor) fills.push(`${r}:${c}=${backgroundColor}`);
      let spec = '';
      if (colspan > 1 || rowspan > 1) spec = `${colspan > 1 ? colspan : ''}${rowspan > 1 ? `.${rowspan}` : ''}+`;
      const simple = paragraphs(cell);
      const header = cell.type.name === 'tableHeader' && !(headerRow && r === 0);
      let content: string;
      if (simple) {
        spec += simple.align === 'center' ? '^' : simple.align === 'right' ? '>' : '';
        if (header) spec += 'h';
        content = simple.list.map((p) => inline(p, context.level)).join('\n\n');
      } else {
        // 箇条書きなどを含むセルは a| にする。見出しセルとは併用できない
        if (header || (headerRow && r === 0)) throw new Unsupported();
        spec += 'a';
        content = blocks(cell, inner);
      }
      cells.push(`${spec}|${content}`);
    });
    // 差分が読みやすいように、見出し行以外は1セルを1行にする
    rows.push(cells.join(headerRow && r === 0 ? ' ' : '\n'));
  });

  const columns = widths.every(Boolean) ? widths.join(',') : `${widths.length}*`;
  const attrs = [`cols="${columns}"`];
  if (headerRow) attrs.unshift('%header');
  if (widths.some(Boolean)) attrs.push(`widths="${widths.map((w) => w || '').join(',')}"`);
  if (fills.length) attrs.push(`fills="${fills.join(';')}"`);
  const caption = node.attrs.caption ? `.${escapeText(node.attrs.caption, context.level, true)}\n` : '';
  return `${caption}[${attrs.join(',')}]\n|===\n${rows.join('\n\n')}\n|===`;
}

/** 記法で表せないブロックは HTML のまま埋め込む */
function passthrough(node: PMNode): string {
  // 表示中の文書で作ると <img> が読み込まれるので、切り離した文書で組み立てる
  const inert = document.implementation.createHTMLDocument('');
  const box = inert.createElement('div');
  box.append(DOMSerializer.fromSchema(node.type.schema).serializeNode(node, { document: inert }));
  box.querySelectorAll('colgroup').forEach((el) => el.remove());
  box.querySelectorAll('table').forEach((el) => {
    el.getAttribute('style'); // Chrome は読み出すまで属性を消せないことがある
    el.removeAttribute('style');
  });
  const body = box.innerHTML.replace(/<(?:table|tbody|tr)\b[^>]*>|<\/(?:td|th|tr|tbody)>/g, '$&\n').replace(/\n$/, '');
  return `++++\n<div data-wd-raw>\n${body}\n</div>\n++++`;
}

const matches = async (source: string, doc: PMNode) =>
  (await asciidocToDoc(source, doc.type.schema)).content.eq(doc.content);

async function verified(node: PMNode): Promise<string> {
  const single = node.type.schema.topNodeType.create(null, Fragment.from(node));
  for (const level of [0, 1, 2] as const) {
    try {
      const out = block(node, { level, nested: false, admonitions: 0, lists: { bullet: 0, ordered: 0 }, quotes: 0 });
      if (await matches(out, single)) return out;
    } catch (e) {
      if (!(e instanceof Unsupported)) throw e;
      break;
    }
  }
  return passthrough(node);
}

/** 目次やタイトルを使う文書では、GitHub などで日本語の見出しになるよう先頭に指定を書く */
function header(doc: PMNode): string {
  const used = new Set<string>();
  doc.descendants((node) => {
    if (node.type.name === 'toc') used.add(`:toc: macro\n:toc-title: 目次\n:toclevels: ${TOC_LEVELS}`);
    if (node.type.name === 'table' && node.attrs.caption) used.add(':table-caption: 表');
    if (node.type.name === 'image' && node.attrs.caption) used.add(':figure-caption: 図');
  });
  return used.size ? `${[...used].sort().join('\n')}\n\n` : '';
}

/** 変更のないブロックは照合し直さない (ノードは不変なので結果も変わらない) */
const cache = new WeakMap<PMNode, string>();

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

export async function docToAsciidoc(source: PMNode): Promise<string> {
  const doc = withoutTrailingParagraph(canonicalize(source));
  const parts: string[] = [];
  let previous: PMNode | undefined;
  for (let i = 0; i < doc.childCount; i++) {
    const node = doc.child(i);
    const original = source.child(i);
    let out = cache.get(original);
    if (out === undefined) cache.set(original, (out = await verified(node)));
    if (previous && isList(previous) && isList(node)) parts.push('//-');
    parts.push(out);
    previous = node;
  }
  const result = `${header(doc)}${parts.join('\n\n')}\n`;
  if (await matches(result, doc)) return result;
  const raw: string[] = [];
  doc.forEach((node) => raw.push(passthrough(node)));
  return `${header(doc)}${raw.join('\n\n')}\n`;
}
