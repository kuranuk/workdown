import { Editor } from '@tiptap/core';
import { EditorState } from '@tiptap/pm/state';
import { assets } from './assets';
import { extensions } from './extensions';
import { overwriteWarning, readFolder, writeFolder } from './folder';
import { chooseDirectory, chooseFile, openDocument, saveFile, type OpenedFile } from './files';
import { docToMarkdown, markdownToDoc } from './markdown';
import { buildRibbon } from './ribbon';
import { packWd, unpackWd } from './wdfile';
import './style.css';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const page = $('page');
const source = $<HTMLTextAreaElement>('source');
const outline = $('outline');

let fileName = '無題.wd';
let handle: FileSystemFileHandle | undefined;
/** フォルダ形式で編集中の保存先 */
let folder: FileSystemDirectoryHandle | undefined;
let dirty = false;
let docFont = '';

function setDocFont(value: string) {
  docFont = value;
  page.style.setProperty('--doc-font', value || null);
}

const editor = new Editor({
  element: page,
  extensions: extensions(),
  editorProps: {
    handlePaste: (_view, event) => insertImageFiles(event.clipboardData?.files),
    handleDrop: (view, event, _slice, moved) => {
      if (moved) return false;
      const at = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
      return insertImageFiles(event.dataTransfer?.files, at);
    },
    // 貼り付けた HTML に埋め込まれた画像は images/ に取り込む
    transformPastedHTML: (html) =>
      html.replace(/src="(data:image\/[^"]+)"/g, (all, url) => {
        const path = assets.addDataUrl(url);
        return path ? `src="${path}"` : all;
      }),
  },
  onUpdate: () => {
    setDirty(true);
    refresh();
  },
});

/** 画像ファイルがあれば取り込んで挿入する。テキストを含む貼り付けは通常処理に任せる */
function insertImageFiles(list: FileList | undefined | null, at?: number): boolean {
  const images = Array.from(list ?? []).filter((f) => f.type.startsWith('image/'));
  if (!images.length) return false;
  void (async () => {
    const content = [];
    for (const file of images) {
      const src = assets.add(file.name, file.type, new Uint8Array(await file.arrayBuffer()));
      content.push({ type: 'image', attrs: { src, alt: file.name.replace(/\.[^.]*$/, '') } });
    }
    if (at === undefined) editor.chain().focus().insertContent(content).run();
    else editor.chain().focus().insertContentAt(at, content).run();
  })();
  return true;
}

function setDirty(value: boolean) {
  dirty = value;
  $('filename').textContent = (dirty ? '● ' : '') + (folder ? `${folder.name}/` : fileName);
  document.title = `${(folder?.name ?? fileName).replace(/\.(wd|md|markdown)$/i, '')} - Workdown`;
}

let refreshTimer = 0;
function refresh() {
  clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(() => {
    const text = editor.state.doc.textBetween(0, editor.state.doc.content.size, '\n');
    $('count').textContent = `${[...text.replace(/\s/g, '')].length} 文字`;
    if (outline.hidden) return;
    const items: HTMLElement[] = [];
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name !== 'heading') return;
      const button = document.createElement('button');
      button.textContent = node.textContent || '(無題の見出し)';
      button.style.paddingLeft = `${node.attrs.level * 12}px`;
      button.onclick = () => {
        editor.commands.focus(pos + 1);
        (editor.view.nodeDOM(pos) as HTMLElement).scrollIntoView({ block: 'start', behavior: 'smooth' });
      };
      items.push(button);
    });
    outline.replaceChildren(...items);
  }, 150);
}

const inSource = () => !source.hidden;

function loadMarkdown(markdown: string) {
  const doc = markdownToDoc(markdown, editor.schema);
  editor.commands.setContent(doc.toJSON(), { emitUpdate: false });
  // 前の文書に「元に戻す」で戻れないよう、履歴を作り直す
  editor.view.updateState(EditorState.create({ doc: editor.state.doc, plugins: editor.state.plugins }));
  editor.view.dispatch(editor.state.tr); // リボンの表示を更新する
  source.value = markdown;
  refresh();
}

/** ソース表示中の編集を本文に反映する */
function applySource() {
  if (!inSource() || source.value === source.defaultValue) return;
  source.defaultValue = source.value;
  editor.commands.setContent(markdownToDoc(source.value, editor.schema).toJSON());
}

function toggleSource() {
  if (inSource()) {
    applySource();
    source.hidden = true;
    page.hidden = false;
  } else {
    source.value = source.defaultValue = docToMarkdown(editor.state.doc);
    source.hidden = false;
    page.hidden = true;
  }
}
source.addEventListener('input', () => setDirty(true));

const confirmDiscard = () => !dirty || confirm('保存していない変更があります。破棄しますか？');

function newDocument() {
  if (!confirmDiscard()) return;
  if (inSource()) toggleSource();
  assets.clear();
  loadMarkdown('');
  setDocFont('');
  fileName = '無題.wd';
  handle = undefined;
  folder = undefined;
  setDirty(false);
}

async function load({ file, handle: fileHandle }: OpenedFile) {
  try {
    const isWd = /\.(wd|zip)$/i.test(file.name);
    let markdown: string;
    let font = '';
    if (isWd) {
      const content = unpackWd(new Uint8Array(await file.arrayBuffer()), assets);
      markdown = content.markdown;
      font = content.settings.font ?? '';
    } else {
      markdown = await file.text();
      assets.clear();
    }
    if (inSource()) toggleSource();
    setDocFont(font);
    loadMarkdown(markdown);
    // .md を開いた場合は、上書きせず .wd として保存する
    fileName = isWd ? file.name : file.name.replace(/\.[^.]*$/, '') + '.wd';
    handle = isWd ? fileHandle : undefined;
    folder = undefined;
    setDirty(false);
  } catch (e) {
    alert(`開けませんでした: ${(e as Error).message}`);
  }
}

async function open() {
  if (!confirmDiscard()) return;
  const opened = await openDocument();
  if (opened) await load(opened);
}

async function openFolder() {
  if (!confirmDiscard()) return;
  try {
    const dir = await chooseDirectory();
    if (!dir) return;
    const { markdown, settings } = await readFolder(dir, assets);
    if (inSource()) toggleSource();
    setDocFont(settings.font ?? '');
    loadMarkdown(markdown);
    folder = dir;
    fileName = `${dir.name}.wd`;
    handle = undefined;
    setDirty(false);
  } catch (e) {
    alert(`開けませんでした: ${(e as Error).message}`);
  }
}

/** 本文が変わっていなければ「保存済み」にする */
async function writeTo(dir: FileSystemDirectoryHandle) {
  applySource();
  const saved = editor.state.doc;
  const savedFont = docFont;
  await writeFolder(dir, docToMarkdown(saved), imagePaths(), assets, savedFont ? { font: savedFont } : {});
  folder = dir;
  fileName = `${dir.name}.wd`;
  handle = undefined;
  setDirty(editor.state.doc !== saved || docFont !== savedFont);
}

async function saveToFolder() {
  try {
    const dir = await chooseDirectory();
    if (!dir) return;
    const warning = await overwriteWarning(dir);
    if (warning && !confirm(warning)) return;
    await writeTo(dir);
  } catch (e) {
    alert(`保存できませんでした: ${(e as Error).message}`);
  }
}

function imagePaths() {
  const paths = new Set<string>();
  editor.state.doc.descendants((node) => {
    if (node.type.name === 'image') paths.add(node.attrs.src);
  });
  return paths;
}

async function save(as = false) {
  try {
    if (folder && !as) return await writeTo(folder);
    applySource();
    const saved = editor.state.doc;
    const savedFont = docFont;
    const data = packWd(docToMarkdown(saved), imagePaths(), assets, docFont ? { font: docFont } : {});
    const result = await saveFile(data, fileName, as ? undefined : handle);
    if (!result) return;
    fileName = result.name;
    handle = result.handle;
    folder = undefined;
    setDirty(editor.state.doc !== saved || docFont !== savedFont);
  } catch (e) {
    alert(`保存できませんでした: ${(e as Error).message}`);
  }
}

async function exportMarkdown() {
  applySource();
  await saveFile(docToMarkdown(editor.state.doc), fileName.replace(/\.wd$/i, '') + '.md');
}

function print() {
  if (inSource()) toggleSource();
  window.print();
}

async function insertImage() {
  const file = await chooseFile('image/*');
  if (!file) return;
  const list = new DataTransfer();
  list.items.add(file);
  insertImageFiles(list.files);
}

buildRibbon(editor, $('tabs'), $('tools'), {
  newDocument,
  open,
  save: () => save(),
  saveAs: () => save(true),
  openFolder,
  saveToFolder,
  exportMarkdown,
  print,
  insertImage,
  documentFont: () => docFont,
  setDocumentFont: (value) => {
    setDocFont(value);
    setDirty(true);
  },
  toggleSource,
  toggleOutline: () => {
    outline.hidden = !outline.hidden;
    refresh();
  },
  setZoom: (zoom) => {
    page.style.zoom = String(zoom);
  },
});

window.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey)) return;
  const key = e.key.toLowerCase();
  if (key === 's') void save(e.shiftKey);
  else if (key === 'o') void open();
  else return;
  e.preventDefault();
});

// 文書ファイルのドロップで開く
window.addEventListener(
  'drop',
  (e) => {
    const file = e.dataTransfer?.files[0];
    if (!file || !/\.(wd|md|markdown)$/i.test(file.name)) return;
    e.preventDefault();
    e.stopPropagation();
    if (confirmDiscard()) void load({ file });
  },
  true,
);
window.addEventListener('dragover', (e) => {
  if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
});
window.addEventListener('beforeunload', (e) => {
  if (dirty) e.preventDefault();
});

setDirty(false);
refresh();
editor.commands.focus();
