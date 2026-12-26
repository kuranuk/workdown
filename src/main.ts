import { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { assets } from './assets';
import { extensions } from './extensions';
import { overwriteWarning, readFolder, writeFolder } from './folder';
import { canUseFolders, chooseDirectory, chooseFile, download, openDocument } from './files';
import { asciidocToDoc, docToAsciidoc } from './asciidoc';
import { buildRibbon } from './ribbon';
import { footnotes } from './word';
import './style.css';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const page = $('page');
const source = $<HTMLTextAreaElement>('source');
const outline = $('outline');
const noteList = document.createElement('ol');
noteList.className = 'wd-footnotes';

/** 拡張子なしの文書名 */
let docName = '無題';
/** 編集中の文書フォルダ */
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

page.append(noteList);

/** ページ末尾の脚注一覧。クリックすると編集できる */
function renderFootnotes() {
  const items = footnotes(editor.state.doc).map(({ text, pos }) => {
    const item = document.createElement('li');
    item.textContent = text;
    item.title = 'クリックして編集 (空欄で削除)';
    item.onclick = () => editFootnote(pos);
    return item;
  });
  noteList.replaceChildren(...items);
  noteList.hidden = !items.length;
}

function editFootnote(pos: number) {
  const node = editor.state.doc.nodeAt(pos);
  if (node?.type.name !== 'footnote') return;
  const text = prompt('脚注の内容 (空欄で削除)', node.attrs.text);
  if (text === null) return;
  const { tr } = editor.state;
  if (text.trim()) tr.setNodeMarkup(pos, undefined, { text: text.trim() });
  else tr.delete(pos, pos + node.nodeSize);
  editor.view.dispatch(tr);
}
page.addEventListener('dblclick', (e) => {
  const note = (e.target as HTMLElement).closest('.wd-footnote');
  if (note) editFootnote(editor.view.posAtDOM(note, 0));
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
  $('filename').textContent = (dirty ? '● ' : '') + (folder ? `${folder.name}/` : docName);
  document.title = `${folder?.name ?? docName} - Workdown`;
}

let refreshTimer = 0;
function refresh() {
  clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(() => {
    renderFootnotes();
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

function setContent(doc: PMNode) {
  // 読み込んだノードをそのまま使う (原文との対応を保つ)。前の文書へ「元に戻す」はできないようにする
  editor.view.updateState(EditorState.create({ doc, plugins: editor.state.plugins }));
  editor.view.dispatch(editor.state.tr); // リボンの表示を更新する
  refresh();
}

/** ソース表示中の編集を本文に反映する */
async function applySource() {
  if (!inSource() || source.value === source.defaultValue) return;
  const text = source.value;
  const doc = await asciidocToDoc(text, editor.schema);
  source.defaultValue = text;
  editor.view.dispatch(editor.state.tr.replaceWith(0, editor.state.doc.content.size, doc.content));
}

function showSource(show: boolean) {
  source.hidden = !show;
  page.hidden = show;
}

async function toggleSource() {
  if (inSource()) {
    await applySource();
    showSource(false);
  } else {
    source.value = source.defaultValue = await docToAsciidoc(editor.state.doc);
    showSource(true);
  }
}
source.addEventListener('input', () => setDirty(true));

const confirmDiscard = () => !dirty || confirm('保存していない変更があります。破棄しますか？');

function newDocument() {
  if (!confirmDiscard()) return;
  showSource(false);
  assets.clear();
  setContent(editor.schema.topNodeType.createAndFill()!);
  setDocFont('');
  docName = '無題';
  folder = undefined;
  setDirty(false);
}

/** ファイル1つを読み込む。保存するときは文書フォルダにする */
async function load(file: File) {
  try {
    const doc = await asciidocToDoc(await file.text(), editor.schema);
    assets.clear();
    showSource(false);
    setDocFont('');
    setContent(doc);
    docName = file.name.replace(/\.[^.]*$/, '');
    folder = undefined;
    setDirty(false);
  } catch (e) {
    alert(`開けませんでした: ${(e as Error).message}`);
  }
}

async function open() {
  if (!confirmDiscard()) return;
  const file = await openDocument();
  if (file) await load(file);
}

async function openFolder() {
  if (!confirmDiscard()) return;
  try {
    const dir = await chooseDirectory();
    if (!dir) return;
    const content = await readFolder(dir, assets);
    const doc = await asciidocToDoc(content.source, editor.schema);
    showSource(false);
    setDocFont(content.settings.font ?? '');
    setContent(doc);
    // このアプリ以外で作ったフォルダは、保存時に上書きの確認が出るようにする
    folder = content.managed ? dir : undefined;
    docName = dir.name;
    setDirty(false);
  } catch (e) {
    alert(`開けませんでした: ${(e as Error).message}`);
  }
}

/** 本文が変わっていなければ「保存済み」にする */
async function writeTo(dir: FileSystemDirectoryHandle) {
  await applySource();
  const saved = editor.state.doc;
  const savedFont = docFont;
  const text = await docToAsciidoc(saved);
  await writeFolder(dir, text, imagePaths(), assets, savedFont ? { font: savedFont } : {});
  folder = dir;
  docName = dir.name;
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
    if (node.type.name === 'image') paths.add(assets.resolve(node.attrs.src) ?? node.attrs.src);
    // 原文のブロックから参照している画像も残す
    if (node.type.name === 'asciidoc') {
      const referred = assets.paths().filter((path) => node.textContent.includes(path.slice('images/'.length)));
      referred.forEach((path) => paths.add(path));
    }
  });
  return paths;
}

async function save() {
  if (!canUseFolders()) return exportFile();
  if (!folder) return saveToFolder();
  try {
    await writeTo(folder);
  } catch (e) {
    alert(`保存できませんでした: ${(e as Error).message}`);
  }
}

async function exportFile() {
  await applySource();
  const saved = editor.state.doc;
  download(await docToAsciidoc(saved), `${docName}.adoc`);
  // フォルダに保存できないブラウザでは、これが唯一の保存手段
  if (canUseFolders()) return;
  if (imagePaths().size > 0 || docFont) {
    alert('このブラウザでは画像と基本フォントを保存できません。Chrome か Edge でフォルダに保存してください。');
  } else setDirty(editor.state.doc !== saved);
}

async function print() {
  if (inSource()) await toggleSource();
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
  save,
  openFolder,
  saveToFolder,
  exportFile,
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
  if (key === 's') void (e.shiftKey && canUseFolders() ? saveToFolder() : save());
  else if (key === 'o') void open();
  else return;
  e.preventDefault();
});

// 文書ファイルのドロップで開く
window.addEventListener(
  'drop',
  (e) => {
    const file = e.dataTransfer?.files[0];
    if (!file || !/\.(adoc|asciidoc)$/i.test(file.name)) return;
    e.preventDefault();
    e.stopPropagation();
    if (confirmDiscard()) void load(file);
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
