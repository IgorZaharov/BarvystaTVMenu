/**
 * A bundle: everything one TV needs to draw its pages, in one JSON file at /bundle/<hash>.json.
 * The TV keeps the last bundle for offline work. The server builds it; the display reads it.
 */
import { z } from 'zod';
import { MediaList, Menu } from './menu';
import { BoardSettings, Page } from './types';

export const Bundle = z.object({
  screen: z.object({
    id: z.number().int(),
    name: z.string(),
    /** Time a page stays on screen when there are 2 or more pages and the page has no time of its own. */
    pageSeconds: z.number().int(),
  }),
  /** `seconds`: this page's own time on this TV. Missing in bundles made before per-page times. */
  pages: z.array(z.object({ id: z.number().int(), version: z.number().int(), seconds: z.number().int().nullable().optional(), page: Page })),
  settings: BoardSettings,
  menu: Menu,
  media: MediaList.nullable(),
});
export type Bundle = z.infer<typeof Bundle>;
