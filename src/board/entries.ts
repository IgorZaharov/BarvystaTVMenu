/**
 * Menu entries: what one row of a table, a list or one slide shows.
 * In Poster every size is its own product, named with a size word: «Лате Маленьке», «Лате Середній», «Лате Великий»,
 * «Американо Маленький з молоком». Products with the same name without the size word form one entry with S / M / L.
 */
import type { MenuItem } from './menu';

export type Size = 'S' | 'M' | 'L';
export const SIZES: Size[] = ['S', 'M', 'L'];

export interface Entry {
  /** `g:<base name, lower case>` for a size group, `p:<product id>` for one product. */
  key: string;
  name: string;
  /** Large photo of the first product that has one. */
  image: string | null;
  ids: number[];
  /** Kopecks. One of the two is set. */
  sizes: Partial<Record<Size, number>> | null;
  price: number | null;
}

// A size word as a whole word anywhere in the name. \b does not work with Cyrillic, so spaces are matched instead.
const SIZE_WORD = /(^|\s)(маленьк\p{L}*|середн\p{L}*|велик\p{L}*)(?=\s|$)/iu;
const SIZE_OF: Record<string, Size> = { м: 'S', с: 'M', в: 'L' };

/** «Американо Маленький з молоком» → { base: «Американо з молоком», size: 'S' }; no size word → null. */
export function splitSize(name: string): { base: string; size: Size } | null {
  const m = SIZE_WORD.exec(name);
  if (!m) return null;
  const size = SIZE_OF[m[2]!.charAt(0).toLocaleLowerCase('uk')];
  if (!size) return null;
  const base = (name.slice(0, m.index) + ' ' + name.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim();
  return base ? { base, size } : null;
}

const groupKey = (base: string) => 'g:' + base.toLocaleLowerCase('uk');

/** Items → entries, in menu order (the position of a group is the position of its first size). */
export function toEntries(items: MenuItem[]): Entry[] {
  const out: Entry[] = [];
  const groups = new Map<string, Entry>();
  for (const it of items) {
    const s = splitSize(it.name);
    if (!s) {
      out.push({ key: 'p:' + it.id, name: it.name, image: it.image?.large ?? null, ids: [it.id], sizes: null, price: it.price });
      continue;
    }
    const key = groupKey(s.base);
    let g = groups.get(key);
    if (!g) {
      g = { key, name: s.base, image: null, ids: [], sizes: {}, price: null };
      groups.set(key, g);
      out.push(g);
    }
    g.ids.push(it.id);
    g.image ??= it.image?.large ?? null;
    // Two products for one size (a Poster mistake): the cheaper one is shown.
    const old = g.sizes![s.size];
    g.sizes![s.size] = old === undefined ? it.price : Math.min(old, it.price);
  }
  return out;
}

/** Saved order first (keys that no longer exist are skipped), then new entries in menu order. Hidden keys are removed. */
export function arrange<T extends { key: string }>(entries: T[], order: readonly string[], hidden: readonly string[]): T[] {
  const byKey = new Map(entries.map((e) => [e.key, e]));
  const hide = new Set(hidden);
  const seen = new Set<string>();
  const out: T[] = [];
  for (const k of order) {
    const e = byKey.get(k);
    if (e && !seen.has(k)) {
      seen.add(k);
      if (!hide.has(k)) out.push(e);
    }
  }
  for (const e of entries) if (!seen.has(e.key) && !hide.has(e.key)) out.push(e);
  return out;
}
