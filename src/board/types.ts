/**
 * A page: one 1920x1080 screen, made of 1 to 3 columns with sections (cards) in order.
 * Admin saves it as JSON in D1 (`pages.draft_json` / `published_json`); the display and the admin preview render it.
 *
 * Order and visibility of rows are kept as entry keys (see `entries.ts`): `g:<base name>` for a size group,
 * `p:<product id>` for one product. A key that is not in `order` (a new Poster item) goes to the end.
 */
import { z } from 'zod';

const Id = z.string().min(1).max(40);
const Title = z.string().max(60);
const Keys = z.array(z.string().max(120)).max(300);

const Rows = {
  /** Poster category ids that feed the section. */
  categoryIds: z.array(z.number().int()).min(1).max(10),
  order: Keys.default([]),
  hidden: Keys.default([]),
};

export const SizesSection = z.object({ id: Id, type: z.literal('sizes'), title: Title, ...Rows });
/** rows: one column; rows2: two columns; chips: one card with the common price and the names as chips (teas). */
export const ListStyle = z.enum(['rows', 'rows2', 'chips']);
export const ListSection = z.object({ id: Id, type: z.literal('list'), title: Title, style: ListStyle.default('rows'), ...Rows });

export const AddonKind = z.enum(['bean', 'milk', 'syrup', 'extras']);
export type AddonKind = z.infer<typeof AddonKind>;
export const AddonsSection = z.object({
  id: Id,
  type: z.literal('addons'),
  title: Title,
  groups: z.array(AddonKind).min(1).max(4),
  /** Poster category with extras to add to a drink («Додатки»). */
  extrasCategoryId: z.number().int().optional(),
  hidden: Keys.default([]),
});

export const SlidesSource = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('category'), categoryId: z.number().int() }),
  /** The seasonal category that the season choice of this page picks. */
  z.object({ kind: z.literal('season') }),
]);
export const SlidesSection = z.object({
  id: Id,
  type: z.literal('slides'),
  title: Title,
  source: SlidesSource,
  order: Keys.default([]),
  hidden: Keys.default([]),
  interval: z.number().int().min(3).max(15).default(6),
  logo: z.boolean().default(true),
  zoom: z.boolean().default(true),
});

export const VideoSection = z.object({
  id: Id,
  type: z.literal('video'),
  title: Title,
  /** Drive ids of the videos (see `videoId`), in play order. */
  videos: z.array(z.string().max(120)).min(1).max(20),
  logo: z.boolean().default(true),
});

export const SeasonChoice = z.enum(['auto', 'winter', 'autumn', 'summer']);
export type SeasonChoice = z.infer<typeof SeasonChoice>;
export const SeasonSection = z.object({
  id: Id,
  type: z.literal('season'),
  /** Empty: the title is the season name. */
  title: Title.default(''),
  order: Keys.default([]),
  hidden: Keys.default([]),
});

export const BannerSection = z.object({ id: Id, type: z.literal('banner'), title: Title, text: z.string().max(120).default('') });

/** Small text at the bottom of a column, with the logo («Ціни в гривнях…»). */
export const NoteSection = z.object({ id: Id, type: z.literal('note'), text: z.string().min(1).max(200), logo: z.boolean().default(true) });

export const Section = z.discriminatedUnion('type', [SizesSection, ListSection, AddonsSection, SlidesSection, VideoSection, SeasonSection, BannerSection, NoteSection]);
export type Section = z.infer<typeof Section>;

export const Page = z
  .object({
    name: z.string().min(1).max(40),
    /** Which season the `season` sections and season slides of this page show. */
    season: SeasonChoice.default('auto'),
    columns: z
      .array(
        z.object({
          /** Share of the free width (like CSS fr). */
          width: z.number().positive().max(10),
          /** Fixed width in pixels of the 1920 stage, for a card column; wins over width. */
          px: z.number().int().min(200).max(1200).optional(),
          /** Big heading over the column («Чай»). */
          title: Title.optional(),
          sections: z.array(Section).max(8),
        }),
      )
      .min(1)
      .max(3),
  })
  .superRefine((p, ctx) => {
    const ids = p.columns.flatMap((c) => c.sections.map((s) => s.id));
    if (new Set(ids).size !== ids.length) ctx.addIssue({ code: 'custom', message: 'Section ids must be unique on a page' });
  });
export type Page = z.infer<typeof Page>;
export type PageInput = z.input<typeof Page>;

/** Settings for all TVs (D1 `settings`). */
export const BoardSettings = z.object({
  /** Poster categories turned on in admin. A new Poster category is not in the list, so it starts hidden. */
  shownCategories: z.array(z.number().int()).default([]),
  hiddenItems: z.array(z.number().int()).default([]),
});
export type BoardSettings = z.infer<typeof BoardSettings>;
