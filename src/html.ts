/** 読み込んだ HTML を TipTap の表現に合わせ、文書にする */
import { DOMParser as PMDOMParser, type Node as PMNode, type Schema } from '@tiptap/pm/model';
import { canonicalize } from './tables';

/** DOMParser で作る文書はスクリプトを実行せず、画像も読み込まない */
export const parseBody = (html: string) =>
  // <body> を明示しないと、先頭のコメントが body の外に出てしまう
  new DOMParser().parseFromString(`<body>${html}`, 'text/html').body;

/** チェックリストの項目。mark は項目の先頭にある記号 */
export function toTaskList(ul: Element, mark: RegExp, checked: RegExp) {
  const items = Array.from(ul.children);
  const heads = items.map((li) => {
    let node: ChildNode | null = li.firstChild;
    while (node?.nodeType === 3 && !node.textContent!.trim()) node = node.nextSibling;
    if (node?.nodeName === 'P') node = node.firstChild;
    return node?.nodeType === 3 && mark.test(node.textContent!) ? node : null;
  });
  if (!items.length || heads.some((h) => !h)) return;
  ul.setAttribute('data-type', 'taskList');
  items.forEach((li, i) => {
    const text = heads[i]!;
    li.setAttribute('data-type', 'taskItem');
    li.setAttribute('data-checked', String(checked.test(text.textContent!)));
    text.textContent = text.textContent!.replace(mark, '');
  });
}

export function toDoc(body: HTMLElement, schema: Schema): PMNode {
  body.querySelectorAll('br').forEach((br) => {
    const next = br.nextSibling;
    if (next?.nodeType === 3) next.textContent = next.textContent!.replace(/^\n/, '');
  });
  return canonicalize(PMDOMParser.fromSchema(schema).parse(body));
}
