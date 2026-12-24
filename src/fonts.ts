import { cssValue } from './css';

export interface Font {
  label: string;
  value: string;
}

export const fontValue = (names: string[], generic?: string) =>
  cssValue('font-family', [...names.map((n) => `"${n.replace(/["\\;]/g, '')}"`), ...(generic ? [generic] : [])].join(', '));

export const fontLabel = (value: string) => value.split(',')[0].replace(/["']/g, '').trim();

/** よく使う書体。[表示名, 同じ書体の OS ごとの名前, 代替の総称] */
const CANDIDATES: [string, string[], string][] = [
  ['游ゴシック', ['Yu Gothic', 'YuGothic'], 'sans-serif'],
  ['游明朝', ['Yu Mincho', 'YuMincho'], 'serif'],
  ['メイリオ', ['Meiryo'], 'sans-serif'],
  ['MS ゴシック', ['MS Gothic'], 'monospace'],
  ['MS Pゴシック', ['MS PGothic'], 'sans-serif'],
  ['MS 明朝', ['MS Mincho'], 'serif'],
  ['MS P明朝', ['MS PMincho'], 'serif'],
  ['BIZ UDゴシック', ['BIZ UDGothic'], 'sans-serif'],
  ['BIZ UD明朝', ['BIZ UDMincho'], 'serif'],
  ['ヒラギノ角ゴ', ['Hiragino Sans', 'Hiragino Kaku Gothic ProN'], 'sans-serif'],
  ['ヒラギノ明朝', ['Hiragino Mincho ProN'], 'serif'],
  ['Noto Sans JP', ['Noto Sans JP', 'Noto Sans CJK JP'], 'sans-serif'],
  ['Noto Serif JP', ['Noto Serif JP', 'Noto Serif CJK JP'], 'serif'],
  ['Arial', ['Arial'], 'sans-serif'],
  ['Calibri', ['Calibri'], 'sans-serif'],
  ['Times New Roman', ['Times New Roman'], 'serif'],
  ['Courier New', ['Courier New'], 'monospace'],
];

/** 代替フォントと文字幅が変われば、その書体が入っていると判断する */
function isInstalled(name: string): boolean {
  const context = document.createElement('canvas').getContext('2d')!;
  const width = (family: string) => {
    context.font = `72px ${family}`;
    return context.measureText('abcdefghijklmnopqrstuvwxyz0123456789 あア亜').width;
  };
  return ['monospace', 'serif'].some((base) => width(`"${name}", ${base}`) !== width(base));
}

/** この PC で使える書体 */
export function availableFonts(): Font[] {
  const found = CANDIDATES.filter(([, names]) => names.some(isInstalled)).map(([label, names, generic]) => ({
    label,
    value: fontValue(names, generic),
  }));
  return [
    ...found,
    { label: '明朝 (標準)', value: 'serif' },
    { label: 'ゴシック (標準)', value: 'sans-serif' },
    { label: '等幅 (標準)', value: 'monospace' },
  ];
}

type FontWindow = Window & { queryLocalFonts?: () => Promise<{ family: string }[]> };

export const canListLocalFonts = () => 'queryLocalFonts' in window;

/** PC に入っている全書体 (Chrome / Edge。初回はブラウザが許可を求める) */
export async function localFonts(): Promise<Font[]> {
  const fonts = await (window as FontWindow).queryLocalFonts!();
  return [...new Set(fonts.map((f) => f.family))].map((family) => ({ label: family, value: fontValue([family]) }));
}
