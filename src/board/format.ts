/** Board text. Prices on the TV are plain hryvnias without "₴", as on the cafe's boards today. */

/** 4500 → "45", 4550 → "45,50". */
export function boardPrice(kopecks: number): string {
  const abs = Math.round(Math.abs(kopecks));
  const uah = Math.floor(abs / 100);
  const kop = abs % 100;
  return (kopecks < 0 ? '−' : '') + String(uah) + (kop ? ',' + String(kop).padStart(2, '0') : '');
}

/** An addition's extra price: "у ціні", "+8", "від +25". */
export function addonPrice(min: number, max: number): string {
  if (max <= 0) return 'у ціні';
  if (min === max) return '+' + boardPrice(min);
  // In the price for some drinks, extra for others.
  if (min <= 0) return 'до +' + boardPrice(max);
  return 'від +' + boardPrice(min);
}
