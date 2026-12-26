/** ファイルの読み書き。対応ブラウザでは上書き保存、それ以外はダウンロードする */
export interface OpenedFile {
  file: File;
  handle?: FileSystemFileHandle;
}

type PickerWindow = Window & {
  showOpenFilePicker?: (options: object) => Promise<FileSystemFileHandle[]>;
  showSaveFilePicker?: (options: object) => Promise<FileSystemFileHandle>;
  showDirectoryPicker?: (options: object) => Promise<FileSystemDirectoryHandle>;
};
const picker = window as PickerWindow;

const WD_TYPE = { description: 'Workdown 文書', accept: { 'application/zip': ['.wd'] } };
const MD_TYPE = { description: 'Markdown', accept: { 'text/markdown': ['.md'] } };

const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

export function chooseFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

export async function openDocument(): Promise<OpenedFile | null> {
  if (picker.showOpenFilePicker) {
    try {
      const [handle] = await picker.showOpenFilePicker({ types: [WD_TYPE, MD_TYPE] });
      return { file: await handle.getFile(), handle };
    } catch (e) {
      if (isAbort(e)) return null;
      throw e;
    }
  }
  const file = await chooseFile('.wd,.md,.markdown');
  return file && { file };
}

export const canUseFolders = () => 'showDirectoryPicker' in window;

export async function chooseDirectory(): Promise<FileSystemDirectoryHandle | null> {
  try {
    return await picker.showDirectoryPicker!({ mode: 'readwrite' });
  } catch (e) {
    if (isAbort(e)) return null;
    throw e;
  }
}

/** 保存先を返す。キャンセルされたら null */
export async function saveFile(
  data: Uint8Array | string,
  name: string,
  handle?: FileSystemFileHandle,
): Promise<{ name: string; handle?: FileSystemFileHandle } | null> {
  const blob = new Blob([typeof data === 'string' ? data : data.slice()]);
  if (picker.showSaveFilePicker) {
    try {
      const target =
        handle ??
        (await picker.showSaveFilePicker({ suggestedName: name, types: [name.endsWith('.md') ? MD_TYPE : WD_TYPE] }));
      const stream = await target.createWritable();
      await stream.write(blob);
      await stream.close();
      return { name: target.name, handle: target };
    } catch (e) {
      if (isAbort(e)) return null;
      throw e;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return { name };
}
