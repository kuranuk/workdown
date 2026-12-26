import { Node, mergeAttributes, type Extensions } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import Image from '@tiptap/extension-image';
import TextAlign from '@tiptap/extension-text-align';
import { Color, FontFamily, FontSize, TextStyle } from '@tiptap/extension-text-style';
import Highlight from '@tiptap/extension-highlight';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { assets } from './assets';
import { Conditional, DescriptionDetails, DescriptionItem, DescriptionList, DescriptionTerm, Document } from './blocks';
import { cssValue } from './css';
import { Admonition, AsciidocBlock, CaptionTable, Footnote, Toc } from './word';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    pageBreak: { insertPageBreak: () => ReturnType };
  }
}

const PageBreak = Node.create({
  name: 'pageBreak',
  group: 'block',
  atom: true,
  selectable: true,
  parseHTML: () => [{ tag: 'div[data-page-break]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-page-break': '' })],
  addCommands() {
    return {
      insertPageBreak:
        () =>
        ({ commands }) =>
          commands.insertContent({ type: this.name }),
    };
  },
});

/**
 * style 属性を書かれたまま読む。el.style 経由だと #d32f2f が rgb() に変わり、
 * 保存のたびに値が揺れてしまう
 */
function rawStyle(el: HTMLElement, property: string): string | null {
  let value: string | null = null;
  for (const declaration of (el.getAttribute('style') ?? '').split(';')) {
    const colon = declaration.indexOf(':');
    if (declaration.slice(0, colon).trim().toLowerCase() === property) value = declaration.slice(colon + 1).trim();
  }
  return value ? cssValue(property, value) : null;
}

const styleAttribute = (name: string, property: string) => ({
  default: null,
  parseHTML: (el: HTMLElement) => rawStyle(el, property),
  renderHTML: (attrs: Record<string, unknown>) => (attrs[name] ? { style: `${property}: ${attrs[name]}` } : {}),
});

const TextFormat = TextStyle.extend({
  addAttributes() {
    return {
      color: styleAttribute('color', 'color'),
      fontSize: styleAttribute('fontSize', 'font-size'),
      fontFamily: styleAttribute('fontFamily', 'font-family'),
    };
  },
});

const cellBackground = {
  backgroundColor: {
    default: null,
    parseHTML: (el: HTMLElement) => rawStyle(el, 'background-color'),
    renderHTML: (attrs: Record<string, unknown>) =>
      attrs.backgroundColor ? { style: `background-color: ${attrs.backgroundColor}` } : {},
  },
};

const Cell = TableCell.extend({
  addAttributes() {
    return { ...this.parent?.(), ...cellBackground };
  },
});
const HeaderCell = TableHeader.extend({
  addAttributes() {
    return { ...this.parent?.(), ...cellBackground };
  },
});

/** 相対パスの画像を表示し、右下のハンドルで幅を変えられる画像ノード */
const WdImage = Image.extend({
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
  addNodeView() {
    return ({ node, editor, getPos }) => {
      let current = node;
      const dom = document.createElement('span');
      dom.className = 'wd-image';
      const img = document.createElement('img');
      const handle = document.createElement('span');
      handle.className = 'wd-resize';
      const caption = document.createElement('span');
      caption.className = 'wd-caption';
      const frame = document.createElement('span');
      frame.className = 'wd-frame';
      frame.append(img, handle);
      dom.append(frame, caption);

      const render = () => {
        img.src = assets.url(current.attrs.src);
        img.alt = current.attrs.alt ?? '';
        img.title = current.attrs.title ?? '';
        img.style.width = current.attrs.width ? `${current.attrs.width}px` : '';
        caption.textContent = current.attrs.caption ?? '';
        caption.hidden = !current.attrs.caption;
      };
      render();

      handle.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const startX = e.clientX;
        const zoom = img.getBoundingClientRect().width / img.offsetWidth || 1;
        const startWidth = img.offsetWidth;
        let width = startWidth;
        const move = (ev: PointerEvent) => {
          width = Math.max(24, Math.round(startWidth + (ev.clientX - startX) / zoom));
          img.style.width = `${width}px`;
        };
        const up = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
          const pos = getPos();
          if (pos === undefined) return;
          editor.view.dispatch(
            editor.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, width, height: null }),
          );
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      });

      return {
        dom,
        update: (next) => {
          if (next.type !== current.type) return false;
          current = next;
          render();
          return true;
        },
        ignoreMutation: () => true,
      };
    };
  },
});

export function extensions(): Extensions {
  return [
    StarterKit.configure({ link: { openOnClick: false }, document: false }),
    Document,
    CaptionTable,
    TableRow,
    HeaderCell,
    Cell,
    WdImage.configure({ inline: true }),
    TextAlign.configure({ types: ['heading', 'paragraph'] }),
    TextFormat,
    // コマンドだけ使い、属性の定義は TextFormat にまとめる
    Color.extend({ addGlobalAttributes: () => [] }),
    FontSize.extend({ addGlobalAttributes: () => [] }),
    FontFamily.extend({ addGlobalAttributes: () => [] }),
    // 色のない蛍光ペンが空文字にならないようにする
    Highlight.extend({
      addAttributes() {
        return {
          color: {
            default: null,
            parseHTML: (el: HTMLElement) => el.getAttribute('data-color') || rawStyle(el, 'background-color'),
            renderHTML: (attrs: Record<string, unknown>) =>
              attrs.color ? { 'data-color': attrs.color, style: `background-color: ${attrs.color}` } : {},
          },
        };
      },
    }).configure({ multicolor: true }),
    Subscript,
    Superscript,
    TaskList,
    TaskItem.configure({ nested: true }),
    PageBreak,
    Admonition,
    Footnote,
    Toc,
    AsciidocBlock,
    DescriptionList,
    DescriptionItem,
    DescriptionTerm,
    DescriptionDetails,
    Conditional,
  ];
}
