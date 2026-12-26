/** ファイルとフォルダの選択、ダウンロード */
type PickerWindow = Window & {
  showOpenFilePicker?: (options: object) => Promise<FileSystemFileHandle[]>;
  showDirectoryPicker?: (options: object) => Promise<FileSystemDirectoryHandle>;
};
const picker = window as PickerWindow;

const MD_TYPE = { description: 'Markdown', accept: { 'text/markdown': ['.md', '.markdown'] } };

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

/** Markdown ファイルを選ぶ。キャンセルされたら null */
export async function openDocument(): Promise<File | null> {
  if (picker.showOpenFilePicker) {
    try {
      const [handle] = await picker.showOpenFilePicker({ types: [MD_TYPE] });
      return await handle.getFile();
    } catch (e) {
      if (isAbort(e)) return null;
      throw e;
    }
  }
  return chooseFile('.md,.markdown');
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

export function download(text: string, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
