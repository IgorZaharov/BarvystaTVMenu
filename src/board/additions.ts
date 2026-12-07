/**
 * The additions block: coffee beans, milk and syrups from the Poster option groups, and extras from a category.
 *
 * An item's price already includes the cheapest choice of each required group (Купаж, Бариста). So a choice costs
 * its price minus the cheapest price in its group, per item. Across drinks the extra price differs
 * (a large latte takes more milk), so the board shows the range: "у ціні", "+8", "від +25".
 *
 * Choices with price 0 in a required group are gaps in the Poster data (for example plant milk in «Чай Масала»)
 * and are skipped.
 */
import type { AddonKind } from './types';
import type { MenuItem } from './menu';

export interface AddonChoice {
  key: string;
  name: string;
  /** Kopecks over the cheapest choice. min === max: one price. */
  min: number;
  max: number;
}
export interface AddonGroup {
  kind: AddonKind;
  choices: AddonChoice[];
}

/** Which kind an option group is, by its choice names (group names in Poster are not consistent: «Вбір кави…»). */
export function groupKind(choiceNames: string[]): Exclude<AddonKind, 'extras'> | null {
  const has = (re: RegExp) => choiceNames.some((n) => re.test(n));
  if (has(/сироп/iu)) return 'syrup';
  if (has(/кава|декаф/iu)) return 'bean';
  if (has(/молоко/iu)) return 'milk';
  return null;
}

const choiceKey = (name: string) => name.normalize('NFC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('uk');

export function additionGroups(items: MenuItem[], kinds: AddonKind[], extras: MenuItem[] = []): AddonGroup[] {
  const acc = new Map<AddonKind, Map<string, AddonChoice>>();
  const add = (kind: AddonKind, name: string, delta: number) => {
    let g = acc.get(kind);
    if (!g) acc.set(kind, (g = new Map()));
    const key = choiceKey(name);
    const c = g.get(key);
    if (!c) g.set(key, { key, name: name.trim(), min: delta, max: delta });
    else {
      c.min = Math.min(c.min, delta);
      c.max = Math.max(c.max, delta);
    }
  };
  for (const it of items) {
    for (const o of it.options) {
      const kind = groupKind(o.choices.map((c) => c.name));
      if (!kind || !kinds.includes(kind)) continue;
      const required = o.min >= 1;
      // Price 0: a data gap in a required group, «Без сиропу» in an optional one. Neither is shown.
      const priced = o.choices.filter((c) => c.price > 0);
      if (!priced.length) continue;
      const base = required ? Math.min(...priced.map((c) => c.price)) : 0;
      for (const c of priced) add(kind, c.name, c.price - base);
    }
  }
  if (kinds.includes('extras')) for (const it of extras) add('extras', it.name, it.price);
  return kinds
    .map((kind) => ({ kind, choices: [...(acc.get(kind)?.values() ?? [])].sort((a, b) => a.min - b.min || a.name.localeCompare(b.name, 'uk')) }))
    .filter((g) => g.choices.length > 0);
}
