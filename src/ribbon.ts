/** Word 風のリボン (タブ + ボタン)。表の中にカーソルがあると「表」タブが現れる */
import type { ChainedCommands, Editor } from '@tiptap/core';
import { NodeSelection, Selection } from '@tiptap/pm/state';
import { cssValue } from './css';
import { canUseFolders } from './files';
import { ADMONITIONS, type AdmonitionKind } from './word';
import { conditionLabel } from './blocks';
import { availableFonts, canListLocalFonts, fontLabel, fontValue, localFonts, type Font } from './fonts';

export interface Actions {
  newDocument(): void;
  open(): void;
  save(): void;
  openFolder(): void;
  saveToFolder(): void;
  exportFile(): void;
  print(): void;
  insertImage(): void;
  documentFont(): string;
  setDocumentFont(value: string): void;
  toggleSource(): void;
  toggleOutline(): void;
  setZoom(zoom: number): void;
}

type Sync = () => void;

export function buildRibbon(editor: Editor, tabBar: HTMLElement, tools: HTMLElement, actions: Actions) {
  const syncs: Sync[] = [];
  const chain = () => editor.chain().focus();

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') => {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  };

  /** 目次などを挿入すると選択されたままになり、次の入力で消えてしまうので、後ろへ移る */
  const moveAfter = (c: ChainedCommands) =>
    c.command(({ tr, state }) => {
      if (!(tr.selection instanceof NodeSelection)) return true;
      const end = tr.selection.to;
      if (end === tr.doc.content.size) tr.insert(end, state.schema.nodes.paragraph.create());
      tr.setSelection(Selection.near(tr.doc.resolve(end), 1));
      return true;
    });

  function button(label: string, title: string, onClick: () => void, active?: () => boolean, enabled?: () => boolean) {
    const b = el('button', '', label);
    b.type = 'button';
    b.title = title;
    // クリックで本文の選択が外れないようにする
    b.onmousedown = (e) => e.preventDefault();
    b.onclick = onClick;
    if (active) syncs.push(() => b.classList.toggle('active', active()));
    if (enabled) syncs.push(() => (b.disabled = !enabled()));
    return b;
  }

  function folderButton(label: string, title: string, onClick: () => void) {
    const b = button(label, title, onClick);
    if (!canUseFolders()) {
      b.disabled = true;
      b.title = 'フォルダの読み書きは Chrome / Edge で使えます';
    }
    return b;
  }

  const command = (
    label: string,
    title: string,
    apply: (c: ChainedCommands) => ChainedCommands,
    active?: () => boolean,
    enabled?: () => boolean,
  ) => button(label, title, () => apply(chain()).run(), active, enabled);

  function select(title: string, options: [string, string][], onChange: (v: string) => void, value: () => string) {
    const s = el('select');
    s.title = title;
    for (const [v, label] of options) s.add(new Option(label, v));
    s.onchange = () => onChange(s.value);
    syncs.push(() => (s.value = value()));
    return s;
  }

  function color(label: string, title: string, initial: string, onPick: (v: string) => void, onClear: () => void) {
    const box = el('span', 'color');
    const input = el('input');
    input.type = 'color';
    input.value = initial;
    input.title = `${title}の色を選ぶ`;
    input.onchange = () => {
      main.style.borderBottomColor = input.value;
      onPick(input.value);
    };
    const main = button(label, title, () => onPick(input.value));
    main.style.borderBottom = `3px solid ${initial}`;
    box.append(main, input, button('×', `${title}を解除`, onClear));
    return box;
  }

  // フォント欄は「文字」と「文書全体」で同じ一覧を使う
  let fonts = availableFonts();
  const fontSelects: (() => void)[] = [];

  function fontSelect(title: string, defaultLabel: string, onChange: (v: string) => void, value: () => string) {
    const s = el('select', 'font');
    s.title = title;
    const show = () => {
      const current = value();
      // 一覧にない書体が使われている文書でも、名前を表示する
      if (current && !Array.from(s.options).some((o) => o.value === current))
        s.add(new Option(fontLabel(current), current), 1);
      s.value = current;
    };
    const fill = () => {
      s.replaceChildren(new Option(defaultLabel, ''), ...fonts.map((f) => new Option(f.label, f.value)));
      if (canListLocalFonts()) s.add(new Option('PC の全フォントを読み込む…', ':load'));
      s.add(new Option('フォント名を指定…', ':name'));
      show();
    };
    s.onchange = async () => {
      const picked = s.value;
      if (picked === ':load') {
        try {
          const all = await localFonts();
          if (!all.length) throw new Error();
          const known = new Set(fonts.map((f) => f.value));
          fonts = [...fonts, ...all.filter((f: Font) => !known.has(f.value))];
          fontSelects.forEach((f) => f());
        } catch {
          alert('フォントの一覧を取得できませんでした。「フォント名を指定…」をお使いください。');
          show();
        }
      } else if (picked === ':name') {
        const name = prompt('フォント名')?.trim();
        if (name) onChange(fontValue([name]));
        show();
      } else onChange(picked);
    };
    fontSelects.push(fill);
    syncs.push(show);
    fill();
    return s;
  }

  const line = (...items: HTMLElement[]) => {
    const row = el('div', 'row');
    row.append(...items);
    return row;
  };
  const stack = (...rows: HTMLElement[]) => {
    const box = el('div');
    box.append(...rows);
    return box;
  };

  const group = (name: string, ...items: HTMLElement[]) => {
    const g = el('div', 'group');
    const row = el('div', 'row');
    row.append(...items);
    g.append(row, el('div', 'group-name', name));
    return g;
  };

  // 表の挿入: Word のようにマス目で行数・列数を選ぶ
  function tablePicker() {
    const box = el('span', 'dropdown');
    const panel = el('div', 'panel');
    panel.hidden = true;
    const grid = el('div', 'grid');
    const size = el('div', 'grid-size', '行 × 列');
    const cells: HTMLButtonElement[] = [];
    const paint = (rows: number, cols: number) => {
      cells.forEach((c, i) => c.classList.toggle('on', Math.floor(i / 10) < rows && i % 10 < cols));
      size.textContent = `${rows} 行 × ${cols} 列`;
    };
    for (let r = 1; r <= 8; r++) {
      for (let c = 1; c <= 10; c++) {
        const cell = button('', `${r} 行 × ${c} 列`, () => {
          panel.hidden = true;
          chain().insertTable({ rows: r, cols: c, withHeaderRow: true }).run();
        });
        cell.onmouseenter = () => paint(r, c);
        cells.push(cell);
        grid.append(cell);
      }
    }
    panel.append(grid, size);
    const toggle = button('▦ 表 ▾', '表を挿入', () => {
      panel.hidden = !panel.hidden;
      paint(0, 0);
    });
    document.addEventListener('mousedown', (e) => {
      if (!box.contains(e.target as Node)) panel.hidden = true;
    });
    box.append(toggle, panel);
    return box;
  }

  function editLink() {
    const current = editor.getAttributes('link').href ?? '';
    const href = prompt('リンク先の URL (空欄で解除)', current);
    if (href === null) return;
    if (!href) chain().extendMarkRange('link').unsetLink().run();
    else if (editor.state.selection.empty && !current)
      chain().insertContent({ type: 'text', text: href, marks: [{ type: 'link', attrs: { href } }] }).run();
    else chain().extendMarkRange('link').setLink({ href }).run();
  }

  function insertFootnote() {
    const text = prompt('脚注の内容')?.trim();
    if (!text) return;
    const { to } = editor.state.selection; // 選択した語の直後に番号を付ける
    chain().insertContentAt(to, { type: 'footnote', attrs: { text } }).run();
  }

  function insertTerm() {
    chain()
      .insertContent({
        type: 'descriptionList',
        content: [
          { type: 'descriptionItem', content: [{ type: 'descriptionTerm' }, { type: 'descriptionDetails', content: [{ type: 'paragraph' }] }] },
        ],
      })
      .command(({ tr }) => {
        // カーソルを挿入した用語の中に置く
        let target = -1;
        tr.doc.descendants((node, pos) => {
          if (node.type.name === 'descriptionTerm' && !node.childCount && pos < tr.selection.from) target = pos + 1;
        });
        if (target >= 0) tr.setSelection(Selection.near(tr.doc.resolve(target), 1));
        return true;
      })
      .run();
  }

  function editCondition() {
    const inside = editor.isActive('conditional');
    const current = editor.getAttributes('conditional');
    const name = prompt(
      '条件にする属性名 (「!」を付けると、定義されていないとき。空欄で条件を解除)',
      inside ? `${current.directive === 'ifndef' ? '!' : ''}${current.target}` : 'env-github',
    );
    if (name === null) return;
    const target = name.trim().replace(/^!/, '').replace(/[\s[\]]/g, '');
    const attrs = { directive: name.trim().startsWith('!') ? 'ifndef' : 'ifdef', target };
    if (!target) chain().lift('conditional').run();
    else if (inside) chain().updateAttributes('conditional', attrs).run();
    else if (!chain().wrapIn('conditional', attrs).run()) alert(`ここには置けません (${conditionLabel(attrs.directive, target)})`);
  }

  function editCaption(type: 'table' | 'image', label: string) {
    const text = prompt(`${label} (空欄で削除)`, editor.getAttributes(type).caption ?? '');
    if (text !== null) chain().updateAttributes(type, { caption: text.trim() || null }).run();
  }

  const align = (value: 'left' | 'center' | 'right' | 'justify', label: string, title: string) =>
    command(label, title, (c) => c.setTextAlign(value), () => editor.isActive({ textAlign: value }));

  const tabs: Record<string, HTMLElement[]> = {
    ファイル: [
      group(
        'ファイル',
        button('新規', '新しい文書', actions.newDocument),
        folderButton('フォルダを開く', 'README.adoc と images/ のある文書フォルダを開く', actions.openFolder),
        button('保存', '保存 (Ctrl+S)', actions.save),
        folderButton('別のフォルダに保存', '選んだフォルダに保存する (Ctrl+Shift+S)', actions.saveToFolder),
      ),
      group(
        'ファイル単体',
        button('ファイルを開く', '.adoc ファイルを開く (Ctrl+O)', actions.open),
        button('.adoc 書き出し', '本文だけを AsciiDoc で書き出す (画像は含みません)', actions.exportFile),
      ),
      group('出力', button('印刷 / PDF', '印刷・PDF として保存', actions.print)),
    ],
    ホーム: [
      group(
        '元に戻す',
        command('↶', '元に戻す (Ctrl+Z)', (c) => c.undo(), undefined, () => editor.can().undo()),
        command('↷', 'やり直し (Ctrl+Y)', (c) => c.redo(), undefined, () => editor.can().redo()),
      ),
      group(
        'スタイル',
        select(
          '段落スタイル',
          [['0', '標準'], ...[1, 2, 3, 4, 5, 6].map((n): [string, string] => [String(n), `見出し ${n}`])],
          (v) => {
            if (v === '0') chain().setParagraph().run();
            else chain().setHeading({ level: Number(v) as 1 }).run();
          },
          () => String(editor.isActive('heading') ? editor.getAttributes('heading').level : 0),
        ),
      ),
      group(
        'フォント',
        fontSelect(
          '選択した文字のフォント',
          '(本文と同じ)',
          (v) => (v ? chain().setFontFamily(v).run() : chain().unsetFontFamily().run()),
          () => editor.getAttributes('textStyle').fontFamily ?? '',
        ),
        select(
          '文字サイズ',
          [['', '標準'], ...[8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48].map((n): [string, string] => [`${n}pt`, String(n)])],
          (v) => (v ? chain().setFontSize(v).run() : chain().unsetFontSize().run()),
          () => editor.getAttributes('textStyle').fontSize ?? '',
        ),
        command('B', '太字 (Ctrl+B)', (c) => c.toggleBold(), () => editor.isActive('bold')),
        command('I', '斜体 (Ctrl+I)', (c) => c.toggleItalic(), () => editor.isActive('italic')),
        command('U', '下線 (Ctrl+U)', (c) => c.toggleUnderline(), () => editor.isActive('underline')),
        command('S', '取り消し線', (c) => c.toggleStrike(), () => editor.isActive('strike')),
        command('x²', '上付き', (c) => c.unsetSubscript().toggleSuperscript(), () => editor.isActive('superscript')),
        command('x₂', '下付き', (c) => c.unsetSuperscript().toggleSubscript(), () => editor.isActive('subscript')),
        color('A', '文字色', '#d32f2f', (v) => chain().setColor(cssValue('color', v)).run(), () => chain().unsetColor().run()),
        color('蛍', '蛍光ペン', '#fff176', (v) => chain().setHighlight({ color: v }).run(), () => chain().unsetHighlight().run()),
        command('書式クリア', '書式をすべて解除', (c) => c.unsetAllMarks().clearNodes()),
      ),
      group(
        '本文全体',
        fontSelect(
          '文書全体の基本フォント',
          '既定のフォント',
          (v) => {
            actions.setDocumentFont(v);
            sync();
          },
          () => actions.documentFont(),
        ),
      ),
      group(
        '段落',
        stack(
          line(
            command('• 箇条書き', '箇条書き', (c) => c.toggleBulletList(), () => editor.isActive('bulletList')),
            command('1. 番号', '段落番号', (c) => c.toggleOrderedList(), () => editor.isActive('orderedList')),
            command('☑', 'チェックリスト', (c) => c.toggleTaskList(), () => editor.isActive('taskList')),
            command('→', 'インデントを増やす (Tab)', (c) =>
              c.sinkListItem(editor.isActive('taskItem') ? 'taskItem' : 'listItem'),
            ),
            command('←', 'インデントを減らす (Shift+Tab)', (c) =>
              c.liftListItem(editor.isActive('taskItem') ? 'taskItem' : 'listItem'),
            ),
          ),
          line(
            align('left', '左', '左揃え'),
            align('center', '中央', '中央揃え'),
            align('right', '右', '右揃え'),
            align('justify', '両端', '両端揃え'),
            command('❝ 引用', '引用', (c) => c.toggleBlockquote(), () => editor.isActive('blockquote')),
          ),
        ),
      ),
    ],
    挿入: [
      group('表', tablePicker()),
      group(
        '図・リンク',
        button('画像', '画像を挿入 (貼り付けやドラッグでも可)', actions.insertImage),
        button('リンク', 'リンクを設定', editLink, () => editor.isActive('link')),
        button(
          '図のタイトル',
          '選んだ画像にタイトルを付ける (画像だけの段落で使います)',
          () => editCaption('image', '図のタイトル'),
          undefined,
          () => editor.isActive('image'),
        ),
      ),
      group(
        '参考',
        button('用語', '用語と説明の一覧を挿入', insertTerm),
        button('条件', '選んだ段落を ifdef / ifndef の範囲にする', editCondition, () => editor.isActive('conditional')),
        command('目次', '見出しから目次を作る', (c) => moveAfter(c.insertContent({ type: 'toc' }))),
        button('脚注', '脚注を挿入', insertFootnote),
        select(
          '注記',
          [['', '注記…'], ...Object.entries(ADMONITIONS)],
          (v) => v && chain().toggleAdmonition(v as AdmonitionKind).run(),
          () => '',
        ),
      ),
      group(
        'その他',
        command('コード', 'コードブロック', (c) => c.toggleCodeBlock(), () => editor.isActive('codeBlock')),
        command('`x`', '文中のコード', (c) => c.toggleCode(), () => editor.isActive('code')),
        command('区切り線', '水平線', (c) => c.setHorizontalRule()),
        command('改ページ', '印刷時にここで改ページ', (c) => moveAfter(c.insertPageBreak())),
      ),
    ],
    表示: [
      group(
        '表示',
        button('見出し一覧', 'ナビゲーションを表示', actions.toggleOutline),
        button('AsciiDoc', 'AsciiDoc ソースを表示・編集', actions.toggleSource),
        select(
          '拡大率',
          [50, 75, 90, 100, 125, 150, 200].map((n): [string, string] => [String(n / 100), `${n}%`]),
          (v) => {
            zoom = v;
            actions.setZoom(Number(v));
          },
          () => zoom,
        ),
      ),
    ],
    表: [
      group('タイトル', button('表のタイトル', '表にタイトルを付ける', () => editCaption('table', '表のタイトル'))),
      group(
        '行と列',
        command('上に行', '上に行を挿入', (c) => c.addRowBefore()),
        command('下に行', '下に行を挿入', (c) => c.addRowAfter()),
        command('左に列', '左に列を挿入', (c) => c.addColumnBefore()),
        command('右に列', '右に列を挿入', (c) => c.addColumnAfter()),
      ),
      group(
        '削除',
        command('行を削除', '行を削除', (c) => c.deleteRow()),
        command('列を削除', '列を削除', (c) => c.deleteColumn()),
        command('表を削除', '表を削除', (c) => c.deleteTable()),
      ),
      group(
        'セル',
        command('結合', '選択したセルを結合 (ドラッグで選択)', (c) => c.mergeCells(), undefined, () => editor.can().mergeCells()),
        command('分割', '結合したセルを分割', (c) => c.splitCell(), undefined, () => editor.can().splitCell()),
        command('見出し行', '見出し行の切り替え', (c) => c.toggleHeaderRow()),
        command('見出し列', '見出し列の切り替え', (c) => c.toggleHeaderColumn()),
        color(
          '塗り',
          'セルの塗りつぶし',
          '#dbe9f7',
          (v) => chain().setCellAttribute('backgroundColor', cssValue('background-color', v)).run(),
          () => chain().setCellAttribute('backgroundColor', null).run(),
        ),
      ),
    ],
  };
  let zoom = '1';

  const panels = new Map<string, HTMLElement>();
  const tabButtons = new Map<string, HTMLElement>();
  let current = 'ホーム';
  const show = (name: string) => {
    current = name;
    panels.forEach((p, n) => (p.hidden = n !== name));
    tabButtons.forEach((b, n) => b.classList.toggle('active', n === name));
  };
  for (const [name, groups] of Object.entries(tabs)) {
    const panel = el('div', 'toolbar');
    panel.append(...groups);
    panels.set(name, panel);
    const tab = button(name, name, () => show(name));
    tabButtons.set(name, tab);
    tabBar.append(tab);
    tools.append(panel);
  }
  tabButtons.get('表')!.classList.add('context');
  show(current);

  function sync() {
    const inTable = editor.isActive('table');
    tabButtons.get('表')!.hidden = !inTable;
    if (!inTable && current === '表') show('ホーム');
    syncs.forEach((s) => s());
  }
  editor.on('transaction', sync);
  sync();
}
