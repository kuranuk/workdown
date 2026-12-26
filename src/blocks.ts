/** 用語 (定義リスト) と、条件付きの範囲 (ifdef / ifndef) */
import { Node, mergeAttributes, type Editor } from '@tiptap/core';
import { Selection, TextSelection } from '@tiptap/pm/state';

export const DescriptionTerm = Node.create({
  name: 'descriptionTerm',
  content: 'inline*',
  defining: true,
  parseHTML: () => [{ tag: 'dt' }],
  renderHTML: ({ HTMLAttributes }) => ['dt', HTMLAttributes, 0],
  addKeyboardShortcuts() {
    return {
      // 用語で Enter を押すと説明へ移る
      Enter: ({ editor }) => {
        const { $from } = editor.state.selection;
        if ($from.parent.type.name !== this.name) return false;
        const next = Selection.near(editor.state.doc.resolve($from.after()), 1);
        editor.view.dispatch(editor.state.tr.setSelection(next).scrollIntoView());
        return true;
      },
    };
  },
});

/** 説明の段落で Enter: 書いてあれば次の用語へ、空なら用語の一覧から出る */
function enterInDetails(editor: Editor): boolean {
  const { state } = editor;
  const { $from, empty } = state.selection;
  const depth = $from.depth;
  if (!empty || depth < 3 || $from.node(depth - 1).type.name !== 'descriptionDetails') return false;
  const { nodes } = state.schema;
  const details = $from.node(depth - 1);
  const atEnd = $from.parentOffset === $from.parent.content.size && $from.index(depth - 1) === details.childCount - 1;
  if (!atEnd) return false;
  const tr = state.tr;
  const itemEnd = $from.after(depth - 2);
  if ($from.parent.content.size) {
    const item = nodes.descriptionItem.createAndFill()!;
    tr.insert(itemEnd, item).setSelection(TextSelection.create(tr.doc, itemEnd + 2));
  } else {
    // 空の項目を消して、一覧の後ろに段落を作る
    const listDepth = depth - 3;
    const listEnd = $from.after(listDepth);
    tr.insert(listEnd, nodes.paragraph.create()).setSelection(TextSelection.create(tr.doc, listEnd + 1));
    if ($from.node(listDepth).childCount > 1) tr.delete($from.before(depth - 2), itemEnd);
    else tr.delete($from.before(listDepth), listEnd);
  }
  editor.view.dispatch(tr.scrollIntoView());
  return true;
}

export const DescriptionDetails = Node.create({
  name: 'descriptionDetails',
  content: 'block+',
  defining: true,
  parseHTML: () => [{ tag: 'dd' }],
  renderHTML: ({ HTMLAttributes }) => ['dd', HTMLAttributes, 0],
  // 段落を分割する既定の動作より先に処理する
  priority: 200,
  addKeyboardShortcuts() {
    return { Enter: ({ editor }) => enterInDetails(editor) };
  },
});

export const DescriptionItem = Node.create({
  name: 'descriptionItem',
  content: 'descriptionTerm+ descriptionDetails',
  defining: true,
  parseHTML: () => [{ tag: 'div[data-ditem]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-ditem': '' }), 0],
});

export const DescriptionList = Node.create({
  name: 'descriptionList',
  group: 'block',
  content: 'descriptionItem+',
  parseHTML: () => [{ tag: 'dl' }],
  renderHTML: ({ HTMLAttributes }) => ['dl', HTMLAttributes, 0],
});

export const conditionLabel = (directive: string, target: string) =>
  `条件: ${target} が${directive === 'ifdef' ? '定義されている' : '定義されていない'}とき`;

/**
 * ifdef / ifndef の範囲。文書の直下と、別の条件の中にだけ置ける
 * (表やリストの中に入ると記法で書けないため)
 */
export const Conditional = Node.create({
  name: 'conditional',
  group: 'conditional',
  content: '(block | conditional)+',
  defining: true,
  addAttributes() {
    const data = (name: string, fallback: string) => ({
      default: fallback,
      parseHTML: (el: HTMLElement) => el.getAttribute(`data-${name}`) ?? fallback,
      renderHTML: (attrs: Record<string, unknown>) => ({ [`data-${name}`]: attrs[name] }),
    });
    return {
      directive: data('directive', 'ifdef'),
      target: data('target', ''),
      /** 指定の行と中身の間に空行を入れるか */
      spaced: {
        default: true,
        parseHTML: (el) => el.getAttribute('data-spaced') !== 'false',
        renderHTML: (attrs) => ({ 'data-spaced': String(attrs.spaced) }),
      },
    };
  },
  parseHTML: () => [{ tag: 'div[data-target]' }],
  renderHTML: ({ node, HTMLAttributes }) => [
    'div',
    mergeAttributes(HTMLAttributes, { 'data-label': conditionLabel(node.attrs.directive, node.attrs.target) }),
    0,
  ],
});

export const Document = Node.create({
  name: 'doc',
  topNode: true,
  content: '(block | conditional)+',
});
