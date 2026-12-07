/**
 * Page + menu + settings → what the TV draws. Pure: the display, the admin preview and the tests call it.
 * Prices stay in kopecks here; `format.ts` turns them into board text.
 */
import { additionGroups, type AddonGroup } from './additions';
import { arrange, toEntries, type Entry } from './entries';
import { videoId, type MediaList, type MediaVideo, type Menu, type MenuCategory, type MenuItem } from './menu';
import { SEASON_TITLE, seasonOf, type Season } from './season';
import type { BoardSettings, Page, Section, SeasonChoice } from './types';

export type ResolvedSection =
  | { type: 'sizes'; id: string; title: string; heads: ('S' | 'M' | 'L')[]; rows: Entry[] }
  | { type: 'list'; id: string; title: string; style: 'rows' | 'rows2' | 'chips'; rows: Entry[] }
  | { type: 'addons'; id: string; title: string; groups: AddonGroup[] }
  | { type: 'slides'; id: string; title: string; interval: number; logo: boolean; zoom: boolean; items: Entry[] }
  | { type: 'video'; id: string; title: string; logo: boolean; videos: MediaVideo[] }
  | { type: 'season'; id: string; title: string; season: Season; heads: ('S' | 'M' | 'L')[]; sized: Entry[]; rows: Entry[] }
  | { type: 'banner'; id: string; title: string; text: string }
  | { type: 'note'; id: string; text: string; logo: boolean };

export interface ResolvedPage {
  name: string;
  columns: { width: number; px?: number; title?: string; sections: ResolvedSection[] }[];
}

export interface ResolveInput {
  page: Page;
  menu: Menu;
  settings: BoardSettings;
  media?: MediaList | null;
}

/** The seasonal category a page shows: a fixed season, or (auto) the one the mobile API shows now. */
export function seasonCategory(menu: Menu, choice: SeasonChoice): MenuCategory | null {
  const seasonal = menu.categories.filter((c) => seasonOf(c.name));
  if (choice === 'auto') return seasonal.find((c) => c.shown !== false) ?? null;
  return seasonal.find((c) => seasonOf(c.name) === choice) ?? null;
}

const headsOf = (rows: Entry[]) => (['S', 'M', 'L'] as const).filter((h) => rows.some((r) => r.sizes?.[h] !== undefined));

export function resolvePage({ page, menu, settings, media }: ResolveInput): ResolvedPage {
  const shown = new Set(settings.shownCategories);
  const hiddenItems = new Set(settings.hiddenItems);
  const season = seasonCategory(menu, page.season);
  // A seasonal category is shown through the season choice, not through the category switches.
  const catOn = (id: number) => shown.has(id) || id === season?.id;
  const itemsOf = (ids: number[]): MenuItem[] => menu.items.filter((i) => ids.includes(i.categoryId) && catOn(i.categoryId) && !hiddenItems.has(i.id));

  const one = (s: Section): ResolvedSection | null => {
    switch (s.type) {
      case 'sizes': {
        const rows = arrange(toEntries(itemsOf(s.categoryIds)).filter((e) => e.sizes), s.order, s.hidden);
        return rows.length ? { type: 'sizes', id: s.id, title: s.title, heads: headsOf(rows), rows } : null;
      }
      case 'list': {
        const rows = arrange(toEntries(itemsOf(s.categoryIds)).filter((e) => !e.sizes), s.order, s.hidden);
        return rows.length ? { type: 'list', id: s.id, title: s.title, style: s.style, rows } : null;
      }
      case 'addons': {
        const drinks = menu.items.filter((i) => catOn(i.categoryId) && !hiddenItems.has(i.id));
        const extras = s.extrasCategoryId !== undefined ? itemsOf([s.extrasCategoryId]) : [];
        const hide = new Set(s.hidden);
        const groups = additionGroups(drinks, s.groups, extras)
          .map((g) => ({ ...g, choices: g.choices.filter((c) => !hide.has(g.kind + ':' + c.key)) }))
          .filter((g) => g.choices.length);
        return groups.length ? { type: 'addons', id: s.id, title: s.title, groups } : null;
      }
      case 'slides': {
        const catId = s.source.kind === 'category' ? s.source.categoryId : season?.id;
        if (catId === undefined) return null;
        const items = arrange(toEntries(itemsOf([catId])), s.order, s.hidden);
        return items.length ? { type: 'slides', id: s.id, title: s.title, interval: s.interval, logo: s.logo, zoom: s.zoom, items } : null;
      }
      case 'video': {
        const byId = new Map((media?.videos ?? []).map((v) => [videoId(v.url), v]));
        const videos = s.videos.map((id) => byId.get(id)).filter((v): v is MediaVideo => !!v);
        return videos.length ? { type: 'video', id: s.id, title: s.title, logo: s.logo, videos } : null;
      }
      case 'season': {
        if (!season) return null;
        const all = arrange(toEntries(itemsOf([season.id])), s.order, s.hidden);
        if (!all.length) return null;
        const sized = all.filter((e) => e.sizes);
        const name = seasonOf(season.name)!;
        return { type: 'season', id: s.id, title: s.title || SEASON_TITLE[name], season: name, heads: headsOf(sized), sized, rows: all.filter((e) => !e.sizes) };
      }
      case 'banner':
        return { type: 'banner', id: s.id, title: s.title, text: s.text };
      case 'note':
        return { type: 'note', id: s.id, text: s.text, logo: s.logo };
    }
  };

  return {
    name: page.name,
    columns: page.columns.map((c) => ({ width: c.width, px: c.px, title: c.title, sections: c.sections.map(one).filter((x): x is ResolvedSection => !!x) })),
  };
}

/** Prices of a page as `<entry key>:<size or "">` → kopecks. */
function priceMap(pages: ResolvedPage[]): Map<string, number> {
  const out = new Map<string, number>();
  const put = (e: Entry) => {
    if (e.price !== null) out.set(e.key + ':', e.price);
    for (const [k, v] of Object.entries(e.sizes ?? {})) if (v !== undefined) out.set(`${e.key}:${k}`, v);
  };
  for (const p of pages)
    for (const c of p.columns)
      for (const s of c.sections) {
        if (s.type === 'sizes' || s.type === 'list') s.rows.forEach(put);
        if (s.type === 'season') [...s.sized, ...s.rows].forEach(put);
        if (s.type === 'slides') s.items.forEach(put);
      }
  return out;
}

/** Price keys whose price differs between two versions (new rows do not count). */
export function changedPrices(prev: ResolvedPage[], next: ResolvedPage[]): Set<string> {
  const a = priceMap(prev);
  const out = new Set<string>();
  for (const [k, v] of priceMap(next)) if (a.has(k) && a.get(k) !== v) out.add(k);
  return out;
}

/** Every photo and video a resolved page uses: the files the TV keeps for offline work. */
export function assetsOf(pages: ResolvedPage[]): string[] {
  const out = new Set<string>();
  for (const p of pages)
    for (const c of p.columns)
      for (const s of c.sections) {
        if (s.type === 'slides') for (const e of s.items) if (e.image) out.add(e.image);
        if (s.type === 'video')
          for (const v of s.videos) {
            out.add(v.url);
            if (v.poster) out.add(v.poster);
          }
      }
  return [...out];
}
