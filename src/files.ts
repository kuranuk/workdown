/** ファイルとフォルダの選択、ダウンロード */
type PickerWindow = Window & {
  showOpenFilePicker?: (options: object) => Promise<FileSystemFileHandle[]>;
  showDirectoryPicker?: (options: object) => Promise<FileSystemDirectoryHandle>;
};
const picker = window as PickerWindow;

const EXTENSIONS = ['.adoc', '.asciidoc', '.md', '.markdown'];
const DOCUMENT_TYPE = { description: 'AsciiDoc / Markdown', accept: { 'text/plain': EXTENSIONS } };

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

/** AsciiDoc か Markdown のファイルを選ぶ。キャンセルされたら null */
export async function openDocument(): Promise<File | null> {
  if (picker.showOpenFilePicker) {
    try {
      const [handle] = await picker.showOpenFilePicker({ types: [DOCUMENT_TYPE] });
      return await handle.getFile();
    } catch (e) {
      if (isAbort(e)) return null;
      throw e;
    }
  }
  return chooseFile(EXTENSIONS.join(','));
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
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
