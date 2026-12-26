/** Markdown の読み込み (保存は AsciiDoc で行う) */
import MarkdownIt from 'markdown-it';
import type { Node as PMNode, Schema } from '@tiptap/pm/model';
import { parseBody, toDoc, toTaskList } from './html';

const md = new MarkdownIt({ html: true });

export function markdownToDoc(source: string, schema: Schema): PMNode {
  const body = parseBody(md.render(source));
  applyTableComments(body);
  body.querySelectorAll('pre > code').forEach((code) => {
    // コードブロック末尾の改行は markdown-it が足したもの
    const last = code.lastChild;
    if (last?.nodeType === 3) last.textContent = last.textContent!.replace(/\n$/, '');
  });
  body.querySelectorAll('ul').forEach((ul) => toTaskList(ul, /^\[[ xX]\](\s|$)/, /^\[[xX]\]/));
  // GFM の表の列揃えは段落の揃えとして取り込む
  body.querySelectorAll<HTMLElement>('th[style*="text-align"], td[style*="text-align"]').forEach((cell) => {
    if (cell.querySelector('p')) return;
    const p = cell.ownerDocument.createElement('p');
    p.style.textAlign = cell.style.textAlign;
    p.append(...Array.from(cell.childNodes));
    cell.append(p);
    cell.style.textAlign = '';
  });
  return toDoc(body, schema);
}

/** 以前の版が書いた <!-- table {...} --> から列幅と塗りを復元する */
function applyTableComments(body: HTMLElement) {
  body.querySelectorAll('table').forEach((table) => {
    let node = table.previousSibling;
    while (node?.nodeType === 3 && !node.textContent!.trim()) node = node.previousSibling;
    const match = node?.nodeType === 8 ? /^\s*table\s+(\{.*\})\s*$/s.exec(node.textContent!) : null;
    if (!match) return;
    let info: { widths?: unknown[]; fills?: Record<string, unknown> };
    try {
      info = JSON.parse(match[1]);
    } catch {
      return;
    }
    Array.from(table.rows).forEach((row, r) => {
      Array.from(row.cells).forEach((cell, c) => {
        const width = info.widths?.[c];
        if (Number.isInteger(width)) cell.setAttribute('colwidth', String(width));
        const fill = info.fills?.[`${r},${c}`];
        if (typeof fill === 'string' && !fill.includes(';')) cell.setAttribute('style', `background-color: ${fill}`);
      });
    });
  });
}
