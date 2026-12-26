/** AsciiDoc のソースを、独立して扱えるブロックに分ける */

const DELIMITER = /^(-{4,}|={4,}|\.{4,}|\*{4,}|_{4,}|\+{4,}|\/{4,}|--|[|!,:]={3,}|```[\w-]*)$/;
/** 中の行を記法として解釈しないブロック */
const VERBATIM = /^(-{4,}|\.{4,}|\+{4,}|\/{4,}|```)/;
const PREFIX = /^(\[.*\]|\.[^\s.].*)$/;
const MARKER = /^\s*([*-]+|\.+|\d+\.|<\d+>)\s/;
const LIST = new RegExp(`${MARKER.source}|^[^/].*(::|;;)(\\s|$)`);
const HEADING = /^={1,6}\s+\S/;
const CONDITION_START = /^(ifdef|ifndef)::\S*\[\]$|^ifeval::\[.*\]$/;
const CONDITION_END = /^endif::\S*\[.*\]$/;

const firstLine = (lines: string[]) => lines.find((l) => !PREFIX.test(l)) ?? '';

/** 空行の後の行が、今のリストの続きか */
function continuesList(chunk: string[], next: string): boolean {
  const first = firstLine(chunk);
  // 定義リストには別の種類のリストも入れ子になる
  return MARKER.test(first) ? MARKER.test(next) : LIST.test(first) && LIST.test(next);
}

export function splitSource(source: string): string[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/[ \t]+$/, ''));
  const chunks: string[] = [];
  let chunk: string[] = [];
  const stack: string[] = [];
  let conditions = 0;
  let header = false;
  const flush = () => {
    while (chunk.length && !chunk[chunk.length - 1]) chunk.pop();
    if (chunk.length) chunks.push(chunk.join('\n'));
    chunk = [];
    header = false;
  };

  lines.forEach((line, i) => {
    const open = stack[stack.length - 1];
    if (open !== undefined) {
      chunk.push(line);
      if (line === open || (open.startsWith('```') && line === '```')) stack.pop();
      else if (!VERBATIM.test(open) && DELIMITER.test(line)) stack.push(line);
      return;
    }
    if (!line) {
      if (!chunk.length) return;
      // 空行で区切られていても、リストは続く
      const next = lines.slice(i + 1).find((l) => l);
      if (conditions || (!header && next && continuesList(chunk, next))) chunk.push(line);
      else flush();
      return;
    }
    // 文書の先頭の「= 題名」と、続く著者や属性の行はまとめて扱う
    if (!chunks.length && !chunk.length && /^= \S/.test(line)) header = true;
    const headingStart = !header && !conditions && HEADING.test(line) && chunk.every((l) => PREFIX.test(l));
    chunk.push(line);
    if (DELIMITER.test(line)) stack.push(line);
    else if (CONDITION_START.test(line)) conditions++;
    else if (CONDITION_END.test(line)) conditions = Math.max(0, conditions - 1);
    else if (headingStart) flush();
  });
  flush();
  return chunks;
}

/** 書き換えても表示が変わらず、見比べても失われたことが分からないマクロ (相互参照、数式、索引など) */
const HIDDEN_MACRO = /<<[^<>]+>>|\b(xref|stem|latexmath|asciimath|icon|indexterm2?):|\(\(.+\)\)/;

/** 表示結果に現れないため、見比べても失われたことが分からない記法があるか */
export function hasHiddenSyntax(chunk: string): boolean {
  let verbatim: string | null = null;
  const found = chunk.split('\n').some((line) => {
    // 取り込みと条件分岐は、コードブロックの中でも解釈される
    if (/^(include|ifdef|ifndef|ifeval|endif)::/.test(line)) return true;
    if (verbatim) {
      if (line === verbatim) verbatim = null;
      return false;
    }
    if (/^\/\/|^:!?\w[\w-]*!?:(\s|$)/.test(line) || HIDDEN_MACRO.test(line)) return true;
    if (VERBATIM.test(line)) verbatim = line;
    return false;
  });
  // 閉じていないブロックは、書き戻すと閉じられてしまう
  return found || verbatim !== null;
}
