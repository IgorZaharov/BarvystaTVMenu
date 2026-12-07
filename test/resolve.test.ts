import { describe, expect, it } from 'vitest';
import { addonRows, additionGroups, groupKind, sentence } from '../src/board/additions';
import { arrange, splitSize, toEntries } from '../src/board/entries';
import { addonPrice, boardPrice } from '../src/board/format';
import { Menu, videoId, type MediaList } from '../src/board/menu';
import { assetsOf, resolvePage, seasonCategory } from '../src/board/resolve';
import { inSeason, seasonOf } from '../src/board/season';
import { BoardSettings, Page, type PageInput } from '../src/board/types';
import fixture from './fixtures/menu.json';

// The live menu of 2026-12-07 (GET app.barvysta.com.ua/v1/menu?lang=uk): 17 categories, 177 items.
const menu = Menu.parse(fixture);
const COFFEE = 1;
const NON_COFFEE = 9;
const EXTRAS = 16;
const WINTER = 22;
const settings = BoardSettings.parse({ shownCategories: [COFFEE, NON_COFFEE, EXTRAS, 7, 17, 11, 6] });
const uah = (k: number | undefined) => (k === undefined ? undefined : k / 100);

const coffeePage: PageInput = {
  name: 'Кава',
  columns: [
    {
      width: 1,
      sections: [
        { id: 'coffee', type: 'sizes', title: 'Кава', categoryIds: [COFFEE] },
        { id: 'classic', type: 'list', title: 'Класика', categoryIds: [COFFEE] },
      ],
    },
    { width: 0.64, sections: [{ id: 'addons', type: 'addons', title: 'Додатки', groups: ['bean', 'milk', 'syrup', 'extras'], extrasCategoryId: EXTRAS }] },
    {
      width: 0.5,
      sections: [
        { id: 'nonCoffee', type: 'slides', title: 'Не кава', source: { kind: 'category', categoryId: NON_COFFEE } },
        { id: 'online', type: 'banner', title: 'Наше меню онлайн', text: 'app.barvysta.com.ua' },
      ],
    },
  ],
};

describe('size words', () => {
  it('finds the size word anywhere in the name', () => {
    expect(splitSize('Лате Маленьке')).toEqual({ base: 'Лате', size: 'S' });
    expect(splitSize('Лате Середній')).toEqual({ base: 'Лате', size: 'M' });
    expect(splitSize('Американо Маленький з молоком')).toEqual({ base: 'Американо з молоком', size: 'S' });
    expect(splitSize('Лате Попкорн Великий')).toEqual({ base: 'Лате Попкорн', size: 'L' });
    expect(splitSize('Еспресо')).toBeNull();
  });

  it('groups sizes of the real coffee menu into S / M / L, no XL', () => {
    const entries = toEntries(menu.items.filter((i) => i.categoryId === COFFEE)).filter((e) => e.sizes);
    const table = Object.fromEntries(entries.map((e) => [e.name, [uah(e.sizes!.S), uah(e.sizes!.M), uah(e.sizes!.L)]]));
    expect(table).toEqual({
      Американо: [45, undefined, 55],
      'Американо з молоком': [50, undefined, 65],
      Капучино: [57, undefined, 90],
      Лате: [60, 72, 100],
    });
  });
});

describe('order and hiding', () => {
  const e = (key: string) => ({ key });
  it('keeps the saved order, adds new entries at the end, drops hidden and gone keys', () => {
    const out = arrange([e('a'), e('b'), e('c'), e('d')], ['c', 'gone', 'a'], ['b']).map((x) => x.key);
    expect(out).toEqual(['c', 'a', 'd']);
  });
});

describe('additions', () => {
  it('sorts option groups by their choice names', () => {
    expect(groupKind(['Купаж Кава', 'Декаф'])).toBe('bean');
    expect(groupKind(['Молоко Бариста', 'Рослинне молоко кокосове'])).toBe('milk');
    expect(groupKind(['Без сиропу', 'Ваніль Сироп Монін'])).toBe('syrup');
  });

  it('computes extra prices over the cheapest choice, across all drinks', () => {
    const groups = additionGroups(menu.items, ['bean', 'milk', 'syrup']);
    const find = (kind: string, name: string) => groups.find((g) => g.kind === kind)!.choices.find((c) => c.name === name)!;
    const arabica = find('bean', 'Арабіка Кава');
    expect([arabica.min, arabica.max]).toEqual([500, 2000]);
    expect(addonPrice(find('bean', 'Купаж Кава').min, find('bean', 'Купаж Кава').max)).toBe('у ціні');
    const lactoseFree = find('milk', 'Молоко безлактозне');
    expect(addonPrice(lactoseFree.min, lactoseFree.max)).toBe('+8');
    const coconut = find('milk', 'Рослинне молоко кокосове');
    expect([coconut.min, coconut.max]).toEqual([2500, 7100]);
    expect(addonPrice(coconut.min, coconut.max)).toBe('від +25');
    const vanilla = find('syrup', 'Ваніль Сироп Монін');
    expect(addonPrice(vanilla.min, vanilla.max)).toBe('+15');
  });
});

describe('resolvePage', () => {
  it('resolves the coffee page like the approved mockup', () => {
    const r = resolvePage({ page: Page.parse(coffeePage), menu, settings });
    const [col1, col2, col3] = r.columns;
    const sizes = col1!.sections[0]!;
    expect(sizes.type === 'sizes' && sizes.heads).toEqual(['S', 'M', 'L']);
    const classic = col1!.sections[1]!;
    expect(classic.type === 'list' && classic.rows.map((x) => [x.name, uah(x.price!)])).toEqual([
      ['Еспресо', 40],
      ['Еспресо Макіато', 45],
      ['Допіо з молоком', 65],
      ['Флет Уайт', 75],
      ['Раф', 85],
      ['Фільтр-кава', 70],
      ['Бейбічино', 29],
      ['Допіо', 60],
    ]);
    const addons = col2!.sections[0]!;
    expect(addons.type === 'addons' && addons.groups.map((g) => g.kind)).toEqual(['bean', 'milk', 'syrup', 'extras']);
    const slides = col3!.sections[0]!;
    expect(slides.type === 'slides' && slides.items.map((x) => x.name)).toEqual(['Матча Лате', 'Вакоча', 'Ходзича']);
  });

  it('follows the saved row order and hides hidden rows; a new item goes to the end', () => {
    const page = Page.parse({
      name: 'x',
      columns: [{ width: 1, sections: [{ id: 'l', type: 'list', title: 'Класика', categoryIds: [COFFEE], order: ['p:618', 'p:9'], hidden: ['p:605'] }] }],
    });
    const s = resolvePage({ page, menu, settings }).columns[0]!.sections[0]!;
    const names = s.type === 'list' ? s.rows.map((x) => x.name) : [];
    expect(names.slice(0, 2)).toEqual(['Бейбічино', 'Еспресо']);
    expect(names).not.toContain('Фільтр-кава');
    expect(names).toHaveLength(7);
  });

  it('hides a section when its category is turned off', () => {
    const r = resolvePage({ page: Page.parse(coffeePage), menu, settings: BoardSettings.parse({ shownCategories: [COFFEE] }) });
    expect(r.columns[2]!.sections.map((s) => s.type)).toEqual(['banner']);
  });

  it('rejects a page with 4 columns or duplicate section ids', () => {
    const col = { width: 1, sections: [] };
    expect(Page.safeParse({ name: 'x', columns: [col, col, col, col] }).success).toBe(false);
    const b = { id: 'same', type: 'banner', title: 'a' };
    expect(Page.safeParse({ name: 'x', columns: [{ width: 1, sections: [b, b] }] }).success).toBe(false);
  });
});

describe('seasonal menu', () => {
  const seasonPage = (season: string) =>
    Page.parse({ name: 'Сезонне', season, columns: [{ width: 1, sections: [{ id: 's', type: 'season' }] }] });

  it('knows the season names and dates (Kyiv)', () => {
    expect(seasonOf('Сезонне Зима')).toBe('winter');
    expect(seasonOf('сезонне  ociнь'.replace('oci', 'осі'))).toBe('autumn');
    expect(seasonOf('Сезонне')).toBeNull();
    expect(inSeason('winter', Date.UTC(2026, 11, 15))).toBe(true);
    expect(inSeason('winter', Date.UTC(2027, 2, 15))).toBe(false);
    expect(inSeason('summer', Date.UTC(2027, 5, 15))).toBe(true);
    // 31 May 22:30 UTC is already 1 June in Kyiv.
    expect(inSeason('summer', Date.UTC(2027, 4, 31, 22, 30))).toBe(true);
  });

  it('auto shows the season the app shows now: winter, with a size table and a list', () => {
    const s = resolvePage({ page: seasonPage('auto'), menu, settings }).columns[0]!.sections[0]!;
    expect(s.type).toBe('season');
    if (s.type !== 'season') return;
    expect(s.title).toBe('Зима');
    expect(s.sized.map((e) => [e.name, uah(e.sizes!.S), uah(e.sizes!.M), uah(e.sizes!.L)])).toEqual([
      ['Лате Попкорн', 85, 95, 100],
      ['Лате Маршмелоу', 85, 95, 100],
    ]);
    expect(s.rows.map((e) => e.name)).toContain('Яблучний пунш');
  });

  it('a fixed season that Poster does not have hides the section', () => {
    expect(resolvePage({ page: seasonPage('summer'), menu, settings }).columns[0]!.sections).toEqual([]);
  });

  it('auto skips a season that is off; a fixed season shows it anyway (TV menu with shown: false)', () => {
    const tvMenu = Menu.parse({
      ...menu,
      categories: [
        ...menu.categories.map((c) => (c.id === WINTER ? { ...c, shown: false } : c)),
        { id: 99, name: 'Сезонне Осінь', sort: 16, parentId: null, image: null, shown: false },
      ],
      items: [...menu.items, { ...menu.items.find((i) => i.id === 36)!, id: 9001, categoryId: 99, name: 'Гарбузовий лате' }],
    });
    expect(seasonCategory(tvMenu, 'auto')).toBeNull();
    const s = resolvePage({ page: seasonPage('autumn'), menu: tvMenu, settings }).columns[0]!.sections[0]!;
    expect(s.type === 'season' && [s.title, s.rows.map((e) => e.name)]).toEqual(['Осінь', ['Гарбузовий лате']]);
  });
});

describe('video card and offline assets', () => {
  const media: MediaList = {
    version: 'v1',
    videos: [
      { url: 'https://app.barvysta.com.ua/media/video/AAA/1.mp4', poster: null, width: 720, height: 1280, duration: 11.8, bytes: 1906077 },
      { url: 'https://app.barvysta.com.ua/media/video/BBB/2.mp4', poster: 'https://app.barvysta.com.ua/media/poster/BBB.jpg', width: 720, height: 1280, duration: 40.7, bytes: 8065488 },
    ],
  };

  it('plays the chosen videos in the saved order and skips ones that are gone', () => {
    expect(videoId(media.videos[0]!.url)).toBe('AAA');
    const page = Page.parse({ name: 'v', columns: [{ width: 1, sections: [{ id: 'v', type: 'video', title: 'Латте-арт', videos: ['BBB', 'GONE', 'AAA'] }] }] });
    const r = resolvePage({ page, menu, settings, media });
    const s = r.columns[0]!.sections[0]!;
    expect(s.type === 'video' && s.videos.map((v) => videoId(v.url))).toEqual(['BBB', 'AAA']);
    expect(assetsOf([r])).toEqual([media.videos[1]!.url, media.videos[1]!.poster, media.videos[0]!.url]);
  });

  it('lists slide photos for the offline store', () => {
    const r = resolvePage({ page: Page.parse(coffeePage), menu, settings });
    expect(assetsOf([r]).length).toBeGreaterThan(0);
    expect(assetsOf([r]).every((u) => u.includes('/v1/img/p/'))).toBe(true);
  });
});

describe('board prices', () => {
  it('formats kopecks as hryvnias without the currency sign', () => {
    expect(boardPrice(4500)).toBe('45');
    expect(boardPrice(4550)).toBe('45,50');
    expect(addonPrice(0, 0)).toBe('у ціні');
    expect(addonPrice(0, 1500)).toBe('до +15');
  });
});

describe('short addition rows for the board', () => {
  const rows = (kind: 'bean' | 'milk' | 'syrup' | 'extras') => {
    const extras = menu.items.filter((i) => i.categoryId === EXTRAS);
    const g = additionGroups(menu.items, [kind], extras)[0]!;
    const r = addonRows(g);
    return { ...r, text: r.rows.map((x) => `${x.name} ${addonPrice(x.min, x.max)}`) };
  };

  it('matches the approved mockup', () => {
    expect(rows('bean').text).toEqual(['Купаж у ціні', 'Арабіка від +5', 'Декаф від +10']);
    const milk = rows('milk');
    expect(milk.text).toEqual(['Бариста у ціні', 'Безлактозне +8', 'Рослинне від +25']);
    expect(milk.note).toBe('Рослинне: бананове, карамельне, кокосове, мигдальне');
    const syrup = rows('syrup');
    expect(syrup.text).toEqual(['Будь-який смак +15']);
    expect(syrup.note).toMatch(/^\d+ смак(и|ів)?, серед них /);
    expect(rows('extras').text).toEqual(['Лимон +8', 'Маршмелоу +10', 'Мед +15', 'Пюре +20', 'Збиті вершки +35']);
  });

  it('writes names in sentence case but keeps quoted names', () => {
    expect(sentence('Еспресо Макіато')).toBe('Еспресо макіато');
    expect(sentence('Рулет «Снікерс»')).toBe('Рулет «Снікерс»');
    expect(sentence('Бургери "Паніні Гриль" Курка')).toBe('Бургери "Паніні Гриль" курка');
  });
});
