/**
 * The menu as the mobile API returns it (`GET /v1/menu`, and later `GET /v1/tv/menu`).
 * Copied from BarvystaBarystaMobile `packages/shared/src/schemas.ts` (Menu) so the two repos stay independent.
 * `shown` exists only in the TV menu: a seasonal category that is out of its dates has `shown: false`.
 */
import { z } from 'zod';

const Image = z.object({ small: z.string(), large: z.string() });
const Choice = z.object({ id: z.number(), name: z.string(), price: z.number() });

export const Menu = z.object({
  version: z.string(),
  currency: z.literal('UAH'),
  categories: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      sort: z.number(),
      parentId: z.number().nullable(),
      image: Image.nullable(),
      shown: z.boolean().optional(),
    }),
  ),
  items: z.array(
    z.object({
      id: z.number(),
      categoryId: z.number(),
      name: z.string(),
      /** Kopecks. Includes the cheapest choice of every required option group. */
      price: z.number(),
      from: z.boolean(),
      unit: z.literal('kg').nullable(),
      image: Image.nullable(),
      description: z.string().nullable(),
      tags: z.array(z.string()),
      variants: z.array(Choice),
      options: z.array(z.object({ id: z.number(), name: z.string(), min: z.number(), max: z.number(), choices: z.array(Choice) })),
    }),
  ),
});
export type Menu = z.infer<typeof Menu>;
export type MenuItem = Menu['items'][number];
export type MenuCategory = Menu['categories'][number];

/** The app media list (`GET /v1/media/signin`), only the part the TV uses. */
export const MediaList = z.object({
  version: z.string(),
  videos: z.array(
    z.object({
      url: z.string(),
      poster: z.string().nullable().optional(),
      width: z.number(),
      height: z.number(),
      duration: z.number(),
      bytes: z.number(),
    }),
  ),
});
export type MediaList = z.infer<typeof MediaList>;
export type MediaVideo = MediaList['videos'][number];

/** `/media/video/<driveId>/<hash>.mp4` → driveId. The hash changes when the file changes; the Drive id stays. */
export function videoId(url: string): string | null {
  const m = /\/media\/video\/([^/]+)\//.exec(url);
  return m ? m[1]! : null;
}
