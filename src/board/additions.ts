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

export interface AddonRow {
  name: string;
  min: number;
  max: number;
}

const TITLE: Record<AddonKind, string> = { bean: 'Зерно', milk: 'Молоко', syrup: 'Сироп Monin', extras: 'До напою' };

/** Plant milk kinds by word stem: «Молоко рослинне банан» and «… бананове» are one kind. */
const PLANT: [RegExp, string][] = [
  [/кокос/iu, 'кокосове'],
  [/банан/iu, 'бананове'],
  [/карамел/iu, 'карамельне'],
  [/мигдал/iu, 'мигдальне'],
  [/вівсян/iu, 'вівсяне'],
];

const span = (rows: { min: number; max: number }[]) => ({ min: Math.min(...rows.map((r) => r.min)), max: Math.max(...rows.map((r) => r.max)) });
const cap = (s: string) => s.charAt(0).toLocaleUpperCase('uk') + s.slice(1);
const strip = (s: string, re: RegExp) => cap(s.replace(re, ' ').replace(/\s+/g, ' ').trim());

/**
 * Short board rows for one group, like the approved mockup:
 * beans without «Кава»; milk without «Молоко», all plant milks as one «Рослинне» row; syrups of one price as one row;
 * extras of one kind and one price («Пюре Груша», «Пюре Ківі») as one row.
 */
export function addonRows(g: AddonGroup): { title: string; rows: AddonRow[]; note: string } {
  if (g.kind === 'bean') return { title: TITLE.bean, rows: g.choices.map((c) => ({ name: strip(c.name, /(^|\s)кава(?=\s|$)/giu), min: c.min, max: c.max })), note: '' };
  if (g.kind === 'milk') {
    const plant = g.choices.filter((c) => /рослинн/iu.test(c.name));
    const kinds = [...new Set(plant.map((c) => PLANT.find(([re]) => re.test(c.name))?.[1] ?? strip(c.name, /рослинне|молоко/giu).toLocaleLowerCase('uk')))];
    const rows: AddonRow[] = g.choices.filter((c) => !plant.includes(c)).map((c) => ({ name: strip(c.name, /молоко/giu), min: c.min, max: c.max }));
    if (plant.length) rows.push({ name: 'Рослинне', ...span(plant) });
    return { title: TITLE.milk, rows, note: kinds.length ? 'Рослинне: ' + kinds.join(', ') : '' };
  }
  if (g.kind === 'syrup') {
    const one = span(g.choices);
    if (one.min !== one.max) return { title: TITLE.syrup, rows: g.choices.map((c) => ({ name: strip(c.name, /сироп|монін|monin/giu), min: c.min, max: c.max })), note: '' };
    const names = g.choices.map((c) => strip(c.name, /сироп|монін|monin/giu).toLocaleLowerCase('uk'));
    return { title: TITLE.syrup, rows: [{ name: 'Будь-який смак', ...one }], note: `${names.length} ${flavours(names.length)}, серед них ${names.slice(0, 4).join(', ')}` };
  }
  // extras: merge items that share the first word and the price.
  const byHead = new Map<string, AddonChoice[]>();
  for (const c of g.choices) {
    const head = c.name.trim().split(/\s+/)[0]!.toLocaleLowerCase('uk') + '|' + c.min;
    byHead.set(head, [...(byHead.get(head) ?? []), c]);
  }
  const rows = [...byHead.values()].map((cs) => (cs.length > 1 ? { name: cap(cs[0]!.name.trim().split(/\s+/)[0]!.toLocaleLowerCase('uk')), ...span(cs) } : { name: sentence(cs[0]!.name), min: cs[0]!.min, max: cs[0]!.max }));
  return { title: TITLE.extras, rows, note: '' };
}

/** 1 смак, 2 смаки, 5 смаків. */
function flavours(n: number): string {
  const d = n % 10;
  const dd = n % 100;
  if (d === 1 && dd !== 11) return 'смак';
  if (d >= 2 && d <= 4 && (dd < 12 || dd > 14)) return 'смаки';
  return 'смаків';
}

/** «Збиті Вершки» → «Збиті вершки». Words inside quotes keep their case («Рулет "Снікерс"»). */
export function sentence(name: string): string {
  let quoted = false;
  return name
    .trim()
    .split(/(\s+)/)
    .map((w, i) => {
      const opens = /^[«"„“]/.test(w);
      const out = i === 0 || quoted || opens ? w : w.toLocaleLowerCase('uk');
      if (opens) quoted = true;
      if (/[»"”]$/.test(w) && (!opens || w.length > 1)) quoted = false;
      return out;
    })
    .join('');
}
