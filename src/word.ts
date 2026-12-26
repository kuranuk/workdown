/** Word にある要素 (注記、脚注、目次、表と図のタイトル) と、原文のまま持つブロック */
import { Node, mergeAttributes, type Editor, type NodeViewRendererProps } from '@tiptap/core';
import { Table, TableView } from '@tiptap/extension-table';
import type { Node as PMNode } from '@tiptap/pm/model';

/** 画面の機能で書き戻せない AsciiDoc の記法。原文を編集し、そのまま保存する */
export const AsciidocBlock = Node.create({
  name: 'asciidoc',
  group: 'block',
  content: 'text*',
  marks: '',
  code: true,
  defining: true,
  parseHTML: () => [{ tag: 'div[data-asciidoc]', preserveWhitespace: 'full' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-asciidoc': '' }), 0],
});

export const ADMONITIONS = {
  note: '注記',
  tip: 'ヒント',
  important: '重要',
  warning: '警告',
  caution: '注意',
} as const;
export type AdmonitionKind = keyof typeof ADMONITIONS;

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    admonition: { toggleAdmonition: (kind: AdmonitionKind) => ReturnType };
  }
}

export const Admonition = Node.create({
  name: 'admonition',
  group: 'block',
  content: 'block+',
  defining: true,
  addAttributes() {
    return {
      kind: {
        default: 'note',
        parseHTML: (el) => el.getAttribute('data-admonition'),
        renderHTML: (attrs) => ({ 'data-admonition': attrs.kind }),
      },
    };
  },
  parseHTML: () => [{ tag: 'div[data-admonition]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', HTMLAttributes, 0],
  addCommands() {
    return {
      // 同じ種類なら解除、別の種類なら変更、注記の外なら囲む
      toggleAdmonition:
        (kind) =>
        ({ editor, commands }) => {
          if (!editor.isActive(this.name)) return commands.wrapIn(this.name, { kind });
          if (editor.isActive(this.name, { kind })) return commands.lift(this.name);
          return commands.updateAttributes(this.name, { kind });
        },
    };
  },
});

/** 脚注。本文には番号だけを表示し、内容はページの末尾に並べる */
export const Footnote = Node.create({
  name: 'footnote',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes() {
    return {
      text: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-footnote'),
        renderHTML: (attrs) => ({ 'data-footnote': attrs.text, title: attrs.text }),
      },
    };
  },
  parseHTML: () => [{ tag: 'span[data-footnote]' }],
  renderHTML: ({ HTMLAttributes }) => ['span', mergeAttributes(HTMLAttributes, { class: 'wd-footnote' })],
});

export function footnotes(doc: PMNode): { text: string; pos: number }[] {
  const list: { text: string; pos: number }[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'footnote') list.push({ text: node.attrs.text, pos });
  });
  return list;
}

/** 目次に載せる見出しの深さ */
export const TOC_LEVELS = 3;

export const Toc = Node.create({
  name: 'toc',
  group: 'block',
  atom: true,
  parseHTML: () => [{ tag: 'div[data-toc]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-toc': '' })],
  addNodeView() {
    return ({ editor }: NodeViewRendererProps) => {
      const dom = document.createElement('nav');
      dom.className = 'wd-toc';
      dom.contentEditable = 'false';
      const render = () => dom.replaceChildren(...tocEntries(editor));
      render();
      editor.on('update', render);
      return { dom, ignoreMutation: () => true, destroy: () => void editor.off('update', render) };
    };
  },
});

function tocEntries(editor: Editor): HTMLElement[] {
  const title = document.createElement('div');
  title.className = 'wd-toc-title';
  title.textContent = '目次';
  const entries: HTMLElement[] = [title];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name !== 'heading' || node.attrs.level > TOC_LEVELS) return;
    const link = document.createElement('a');
    link.textContent = node.textContent;
    link.style.paddingLeft = `${(node.attrs.level - 1) * 1.5}em`;
    link.onclick = () => {
      editor.commands.focus(pos + 1);
      (editor.view.nodeDOM(pos) as HTMLElement).scrollIntoView({ block: 'start', behavior: 'smooth' });
    };
    entries.push(link);
  });
  return entries;
}

/** 表の上にタイトルを表示する */
class CaptionTableView extends TableView {
  private caption = document.createElement('div');

  constructor(...args: ConstructorParameters<typeof TableView>) {
    super(...args);
    this.caption.className = 'wd-table-caption';
    this.caption.contentEditable = 'false';
    this.dom.prepend(this.caption);
    this.showCaption(args[0]);
  }

  update(node: PMNode) {
    const updated = super.update(node);
    if (updated) this.showCaption(node);
    return updated;
  }

  ignoreMutation(mutation: Parameters<TableView['ignoreMutation']>[0]) {
    return this.caption.contains(mutation.target) || super.ignoreMutation(mutation);
  }

  private showCaption(node: PMNode) {
    this.caption.textContent = node.attrs.caption ?? '';
    this.caption.hidden = !node.attrs.caption;
  }
}

export const CaptionTable = Table.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      caption: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-caption'),
        renderHTML: (attrs: Record<string, unknown>) => (attrs.caption ? { 'data-caption': attrs.caption } : {}),
      },
    };
  },
}).configure({ resizable: true, View: CaptionTableView });
