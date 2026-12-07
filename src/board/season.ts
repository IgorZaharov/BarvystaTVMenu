/**
 * Seasonal categories «Сезонне Зима / Осінь / Літо».
 * Same rule as the mobile API (BarvystaBarystaMobile `apps/api/src/menu/visibility.ts`): Kyiv dates,
 * winter December–February, summer June–August, autumn September–November, none in spring.
 */
export type Season = 'winter' | 'autumn' | 'summer';

const SEASON_MONTHS: Record<Season, number[]> = { winter: [12, 1, 2], summer: [6, 7, 8], autumn: [9, 10, 11] };
const SEASON_WORD: Record<string, Season> = { зима: 'winter', літо: 'summer', осінь: 'autumn' };
export const SEASON_TITLE: Record<Season, string> = { winter: 'Зима', autumn: 'Осінь', summer: 'Літо' };

/** «Сезонне Зима» → 'winter'; any other name → null. Case, spaces and a Latin "i" for "і" do not matter. */
export function seasonOf(categoryName: string): Season | null {
  const n = categoryName.normalize('NFC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('uk').replace(/i/g, 'і');
  const m = /^сезонне (зима|літо|осінь)$/u.exec(n);
  return m ? SEASON_WORD[m[1]!]! : null;
}

const KYIV_MONTH = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv', month: 'numeric' });

export function kyivMonth(now: number): number {
  return Number(KYIV_MONTH.format(new Date(now)));
}

export function inSeason(season: Season, now: number): boolean {
  return SEASON_MONTHS[season].includes(kyivMonth(now));
}
