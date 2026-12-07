/**
 * Dev-only routes, on only when ENVIRONMENT is "dev" (.dev.vars). They let a developer fill a local database and
 * pair a TV without the admin site, and sign in to the admin without Telegram. Production answers 404.
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { SEED_PAGES, SEED_SETTINGS } from '../board/seed';
import { Page } from '../board/types';
import { createSession, setSessionCookie } from './auth';
import type { AppEnv } from './env';
import { pairScreen } from './screens';

export const devRoutes = new Hono<AppEnv>();

devRoutes.use('*', async (c, next) => {
  if (c.env.ENVIRONMENT !== 'dev') return c.json({ error: 'NOT_FOUND' }, 404);
  await next();
});

/** Puts the 3 mockup pages (published) and the category settings into an empty database. */
devRoutes.post('/seed', async (c) => {
  const db = c.env.DB;
  const have = await db.prepare('SELECT COUNT(*) AS n FROM pages').first<{ n: number }>();
  if (have && have.n > 0) return c.json({ error: 'NOT_EMPTY' }, 409);
  const at = Date.now();
  const ids: number[] = [];
  for (const p of SEED_PAGES) {
    const json = JSON.stringify(Page.parse(p));
    const r = await db
      .prepare('INSERT INTO pages (name, draft_json, published_json, version, updated_at) VALUES (?, ?, ?, 1, ?) RETURNING id')
      .bind(p.name, json, json, at)
      .first<{ id: number }>();
    ids.push(r!.id);
  }
  await db.prepare("INSERT OR REPLACE INTO settings (key, value_json, updated_at) VALUES ('board', ?, ?)").bind(JSON.stringify(SEED_SETTINGS), at).run();
  return c.json({ pageIds: ids });
});

/** Same as the admin "Додати телевізор" dialog. */
devRoutes.post('/pair', async (c) => {
  const body = z
    .object({ code: z.string().length(6), name: z.string().min(1).max(40), pageIds: z.array(z.number().int()).min(1).max(10), pageSeconds: z.number().int().min(10).max(120).default(30) })
    .safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: 'VALIDATION' }, 400);
  const r = await pairScreen(c.env.DB, body.data);
  return r.ok ? c.json(r) : c.json(r, 400);
});

/** Signs in as an owner (Telegram id 0), for local work before the bot routes exist. */
devRoutes.post('/login', async (c) => {
  setSessionCookie(c, await createSession(c.env.DB, { telegramId: 0, role: 'owner' }));
  return c.json({ telegramId: 0, role: 'owner' });
});
