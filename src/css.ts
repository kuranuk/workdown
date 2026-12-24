/**
 * CSS の値をブラウザが書き戻すときの表記にそろえる (#d32f2f → rgb(...) など)。
 * そろえないと保存した HTML を読み戻したときに値が一致せず、文書全体が HTML 保存になる
 */
export function cssValue(property: string, value: string): string {
  const el = document.createElement('div');
  el.style.cssText = `${property}: ${value}`;
  return el.style.getPropertyValue(property) || value;
}
