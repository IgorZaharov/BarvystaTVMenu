/**
 * The three pages of the approved mockup (design/mockup/project: Main, Screen2, Page3) as page JSON.
 * Used to fill an empty database (dev seed now, first deploy later). Admins change them in the editor afterwards.
 * Category ids are the Poster ids of the live menu: Кава 1, Не кава 9, Чай джемовий 11, Чай листовий 6,
 * Смаколики 7, Їжа 17, Додатки 16.
 */
import type { BoardSettings, PageInput } from './types';

export const SEED_SETTINGS: BoardSettings = { shownCategories: [1, 9, 11, 6, 7, 17, 16], hiddenItems: [] };

/** Ready pages that the owner can start a new page from: mockup pages 1 and 2. */
export const PAGE_TEMPLATES = {
  coffee: 0,
  season: 1,
} as const;
export type PageTemplate = keyof typeof PAGE_TEMPLATES;
export const templatePage = (t: PageTemplate): PageInput => structuredClone(SEED_PAGES[PAGE_TEMPLATES[t]]!);

export const SEED_PAGES: PageInput[] = [
  {
    name: 'Кава',
    columns: [
      {
        width: 1,
        sections: [
          { id: 'coffee', type: 'sizes', title: 'Кава', categoryIds: [1] },
          { id: 'classic', type: 'list', title: 'Класика', style: 'rows2', categoryIds: [1] },
          { id: 'note1', type: 'note', text: 'Ціни в гривнях, з кавою «Купаж» і молоком «Бариста». Інше зерно, молоко й сиропи: дивіться «Додатки».' },
        ],
      },
      { width: 0.64, sections: [{ id: 'addons', type: 'addons', title: 'Додатки', groups: ['bean', 'milk', 'syrup', 'extras'], extrasCategoryId: 16 }] },
      {
        width: 0.5,
        px: 456,
        sections: [
          { id: 'nonCoffee', type: 'slides', title: 'Не кава', source: { kind: 'category', categoryId: 9 } },
          { id: 'online', type: 'banner', title: 'Наше меню онлайн', text: 'app.barvysta.com.ua' },
        ],
      },
    ],
  },
  {
    name: 'Сезонне, чай, їжа',
    columns: [
      {
        width: 1,
        sections: [
          { id: 'season', type: 'season' },
          { id: 'note2', type: 'note', text: 'Ціни в гривнях. Молоко й сиропи: дивіться «Додатки» на сторінці «Кава».' },
        ],
      },
      {
        width: 0.78,
        title: 'Чай',
        sections: [
          { id: 'jam', type: 'list', title: 'Джемовий', style: 'chips', categoryIds: [11] },
          { id: 'leaf', type: 'list', title: 'Листовий', style: 'chips', categoryIds: [6] },
        ],
      },
      {
        width: 0.5,
        px: 456,
        sections: [
          { id: 'food', type: 'slides', title: 'Їжа', source: { kind: 'category', categoryId: 17 } },
          { id: 'sweets', type: 'slides', title: 'Смаколики', source: { kind: 'category', categoryId: 7 } },
        ],
      },
    ],
  },
  {
    name: 'Зима, відео',
    columns: [
      { width: 0.5, px: 456, sections: [{ id: 'vid1', type: 'video', title: 'Латте-арт', videos: ['1CODEqCL3Chxj_RRIcAzxYMVIGlGLj5FN'] }] },
      { width: 1, title: 'Сезонне меню', sections: [{ id: 'seasonSlides', type: 'slides', title: 'Сезонне', source: { kind: 'season' } }] },
      { width: 0.5, px: 456, sections: [{ id: 'vid2', type: 'video', title: 'Свіжа випічка', videos: ['11ZAuJYpJjlJhBYnW9Hq8C_P826lHts9Q'] }] },
    ],
  },
];
