/**
 * 表を Markdown の表で保存するための処理。
 * 列幅とセルの塗りは Markdown の表に書けないので、直前のコメントに記録する。
 *   <!-- table {"widths":[120,null],"fills":{"1,0":"rgb(219, 233, 247)"}} -->
 */
import { Fragment, type Node as PMNode } from '@tiptap/pm/model';

interface TableInfo {
  widths?: (number | null)[];
  /** "行,列" (0 始まり) → 色 */
  fills?: Record<string, string>;
}

const children = (node: PMNode) => {
  const list: PMNode[] = [];
  node.forEach((child) => list.push(child));
  return list;
};

const isMerged = (table: PMNode) =>
  children(table).some((row) => children(row).some((c) => c.attrs.colspan > 1 || c.attrs.rowspan > 1));

function columnWidths(table: PMNode): (number | null)[] {
  const widths: (number | null)[] = [];
  table.forEach((row) =>
    row.forEach((cell, _o, c) => {
      widths[c] ||= cell.attrs.colwidth?.[0] || null;
    }),
  );
  return widths;
}

/**
 * 見た目が同じものを同じ表現にそろえる。
 * 左揃えの指定は指定なしに、列幅は列内の全セルにそろえる
 * (行を追加すると新しいセルには列幅がつかないため)
 */
export function canonicalize(node: PMNode): PMNode {
  if (node.isText) return node;
  let content = children(node).map(canonicalize);
  if (node.type.name === 'table' && !isMerged(node)) {
    const widths = columnWidths(node);
    content = content.map((row) =>
      row.copy(
        Fragment.from(
          children(row).map((cell, c) =>
            widths[c]
              ? cell.type.create({ ...cell.attrs, colwidth: [widths[c]] }, cell.content, cell.marks)
              : cell,
          ),
        ),
      ),
    );
  }
  const attrs = node.attrs.textAlign === 'left' ? { ...node.attrs, textAlign: null } : node.attrs;
  return node.type.create(attrs, Fragment.from(content), node.marks);
}

const ALIGNABLE = [null, 'center', 'right'];

/** 列ごとの揃え。Markdown の表で書けない表なら null */
export function markdownColumns(table: PMNode): (string | null)[] | null {
  const align: (string | null)[] = [];
  const fits = children(table).every((row, r) =>
    children(row).every((cell, c) => {
      const p = cell.firstChild!;
      if (r === 0) align[c] = p.attrs.textAlign ?? null;
      return (
        cell.type.name === (r === 0 ? 'tableHeader' : 'tableCell') &&
        cell.attrs.colspan === 1 &&
        cell.attrs.rowspan === 1 &&
        cell.childCount === 1 &&
        p.type.name === 'paragraph' &&
        ALIGNABLE.includes(align[c]) &&
        (p.attrs.textAlign ?? null) === align[c]
      );
    }),
  );
  return fits ? align : null;
}

export function tableComment(table: PMNode): string | null {
  const info: TableInfo = {};
  const widths = columnWidths(table);
  if (widths.some(Boolean)) info.widths = Array.from(widths, (w) => w ?? null);
  table.forEach((row, _o, r) =>
    row.forEach((cell, _p, c) => {
      if (cell.attrs.backgroundColor) (info.fills ??= {})[`${r},${c}`] = cell.attrs.backgroundColor;
    }),
  );
  return info.widths || info.fills ? `<!-- table ${JSON.stringify(info)} -->` : null;
}

/** 表の直前のコメントを読み、列幅と塗りをセルに反映する */
export function applyTableComments(body: HTMLElement) {
  body.querySelectorAll('table').forEach((table) => {
    let node = table.previousSibling;
    while (node?.nodeType === 3 && !node.textContent!.trim()) node = node.previousSibling;
    const match = node?.nodeType === 8 ? /^\s*table\s+(\{.*\})\s*$/s.exec(node.textContent!) : null;
    if (!match) return;
    let info: TableInfo;
    try {
      info = JSON.parse(match[1]);
    } catch {
      return; // 手で編集して壊れた指定は無視する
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
