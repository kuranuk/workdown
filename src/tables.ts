/** 文書の表現をそろえる処理と、表の列幅の扱い */
import { Fragment, type Node as PMNode } from '@tiptap/pm/model';
import { TableMap } from '@tiptap/pm/tables';

const children = (node: PMNode) => {
  const list: PMNode[] = [];
  node.forEach((child) => list.push(child));
  return list;
};

/** 列ごとの幅 (px)。指定のない列は 0 */
export function columnWidths(table: PMNode): number[] {
  const map = TableMap.get(table);
  const widths = new Array<number>(map.width).fill(0);
  table.descendants((cell, pos, parent) => {
    if (parent?.type.name !== 'tableRow') return true;
    const { left } = map.findCell(pos);
    (cell.attrs.colwidth as number[] | null)?.forEach((w, i) => (widths[left + i] ||= w));
    return false;
  });
  return widths;
}

/** 読み込むと詰められる半角空白 (連続、行頭、行末) を、あらかじめ同じ形にする */
function collapseSpaces(block: PMNode): PMNode[] {
  const inline = children(block);
  const out: PMNode[] = [];
  let atStart = true;
  inline.forEach((node, i) => {
    if (!node.isText) {
      out.push(node);
      atStart = node.type.name === 'hardBreak';
      return;
    }
    let text = node.text!.replace(/[ \t\n]+/g, ' ');
    if (atStart) text = text.replace(/^ /, '');
    const next = inline[i + 1];
    if (!next || next.type.name === 'hardBreak') text = text.replace(/ $/, '');
    if (!text) return;
    atStart = text.endsWith(' ');
    out.push(node.type.schema.text(text, node.marks));
  });
  return out;
}

/**
 * 見た目が同じものを同じ表現にそろえる。
 * 左揃えの指定は指定なしに、列幅は列内の全セルにそろえる
 * (行を追加すると新しいセルには列幅がつかないため)
 */
export function canonicalize(node: PMNode): PMNode {
  if (node.isText) return node;
  let content = node.isTextblock && !node.type.spec.code ? collapseSpaces(node) : children(node).map(canonicalize);
  if (node.type.name === 'table') {
    const map = TableMap.get(node);
    const widths = columnWidths(node);
    let offset = 0;
    content = children(node).map((row, r) => {
      let pos = offset + 1;
      offset += row.nodeSize;
      return content[r].copy(
        Fragment.from(
          children(row).map((original, c) => {
            const { left, right } = map.findCell(pos);
            pos += original.nodeSize;
            const cell = content[r].child(c);
            const own = widths.slice(left, right);
            const colwidth = own.some(Boolean) ? own : null;
            return cell.type.create({ ...cell.attrs, colwidth }, cell.content, cell.marks);
          }),
        ),
      );
    });
  }
  const attrs = node.attrs.textAlign === 'left' ? { ...node.attrs, textAlign: null } : node.attrs;
  return node.type.create(attrs, Fragment.from(content), node.marks);
}
