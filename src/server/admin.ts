/**
 * Admin API (/api/admin/*), for signed-in owners and administrators. Plan: "Admin", "Screens: add and remove TVs".
 *
 * Pages have a draft and a published version. Editing changes only the draft; "Опублікувати" copies the draft to
 * the published version, which the TVs show (within 15 s, on their next poll). Each publish is kept in
 * page_history for rollback. TV page lists and category switches apply at once.
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { BoardSettings, Page, type PageInput } from '../board/types';
import { requireAdmin, requireOwner, sameOrigin } from './auth';
import type { AppEnv } from './env';
import { PAGE_TEMPLATES, type PageTemplate, templatePage } from '../board/seed';
import { pairScreen, readSettings, replaceDevice, screenPageInserts } from './screens';

export const adminRoutes = new Hono<AppEnv>();
adminRoutes.use('*', sameOrigin, requireAdmin);

const IdParam = z.coerce.number().int().positive();
const PageIds = z.array(z.number().int()).min(1).max(10);
const PageSeconds = z.number().int().min(10).max(120);
/** The own time of each page in `pageIds`, in the same order; null: the TV's default `pageSeconds`. */
const PageTimes = z.array(z.number().int().min(10).max(600).nullable()).max(10).optional();
const Name = z.string().trim().min(1).max(40);

const body = async <T>(c: { req: { json: () => Promise<unknown> } }, schema: z.ZodType<T>) => schema.safeParse(await c.req.json().catch(() => null));

async function pagesExist(db: D1Database, ids: number[]): Promise<boolean> {
  const r = await db.prepare(`SELECT COUNT(*) AS n FROM pages WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).first<{ n: number }>();
  return !!r && r.n === new Set(ids).size;
}

// ---- TVs -------------------------------------------------------------------------------------------------------

interface ScreenListRow {
  id: number;
  name: string;
  device_id: string | null;
  page_seconds: number;
  paired_at: number | null;
  last_seen: number | null;
  last_version: string | null;
  app_version: string | null;
  resolution: string | null;
  offline_status: string | null;
  command: string | null;
  bundle_hash: string | null;
  shown_since: number | null;
}

adminRoutes.get('/screens', async (c) => {
  const db = c.env.DB;
  const [screens, links] = await Promise.all([
    db
      .prepare('SELECT s.*, b.created_at AS shown_since FROM screens s LEFT JOIN bundles b ON b.hash = s.last_version ORDER BY s.id')
      .all<ScreenListRow>(),
    db.prepare('SELECT screen_id, page_id, seconds FROM screen_pages ORDER BY screen_id, position').all<{ screen_id: number; page_id: number; seconds: number | null }>(),
  ]);
  return c.json({
    now: Date.now(),
    screens: screens.results.map((s) => ({
      id: s.id,
      name: s.name,
      pageIds: links.results.filter((l) => l.screen_id === s.id).map((l) => l.page_id),
      pageSeconds: s.page_seconds,
      /** The time of each page, in the order of pageIds: its own, or the TV's default. */
      pageTimes: links.results.filter((l) => l.screen_id === s.id).map((l) => l.seconds ?? s.page_seconds),
      device: s.device_id ? s.device_id.slice(-4).toUpperCase() : null,
      pairedAt: s.paired_at,
      lastSeen: s.last_seen,
      appVersion: s.app_version,
      resolution: s.resolution,
      offline: s.offline_status ? (JSON.parse(s.offline_status) as { ready: boolean; bytes: number; missing: number }) : null,
      /** The TV shows the newest version. */
      current: !!s.bundle_hash && s.last_version === s.bundle_hash,
      /** When the version the TV shows was made. */
      shownSince: s.shown_since,
      command: s.command,
    })),
  });
});

adminRoutes.post('/screens', async (c) => {
  const b = await body(c, z.object({ code: z.string().trim().length(6), name: Name, pageIds: PageIds, pageSeconds: PageSeconds, pageTimes: PageTimes }));
  if (!b.success || (b.data.pageTimes && b.data.pageTimes.length !== b.data.pageIds.length)) return c.json({ error: 'VALIDATION' }, 400);
  const r = await pairScreen(c.env.DB, b.data);
  return r.ok ? c.json(r) : c.json(r, 400);
});

adminRoutes.put('/screens/:id', async (c) => {
  const id = IdParam.parse(c.req.param('id'));
  const b = await body(c, z.object({ name: Name, pageIds: PageIds, pageSeconds: PageSeconds, pageTimes: PageTimes }));
  if (!b.success || (b.data.pageTimes && b.data.pageTimes.length !== b.data.pageIds.length)) return c.json({ error: 'VALIDATION' }, 400);
  const db = c.env.DB;
  if (!(await pagesExist(db, b.data.pageIds))) return c.json({ error: 'PAGE_UNKNOWN' }, 400);
  const r = await db.prepare('UPDATE screens SET name = ?, page_seconds = ? WHERE id = ?').bind(b.data.name, b.data.pageSeconds, id).run();
  if (r.meta.changes !== 1) return c.json({ error: 'NOT_FOUND' }, 404);
  await db.batch([
    db.prepare('DELETE FROM screen_pages WHERE screen_id = ?').bind(id),
    ...screenPageInserts(db, id, b.data.pageIds, b.data.pageTimes),
  ]);
  return c.json({ ok: true });
});

adminRoutes.post('/screens/:id/command', async (c) => {
  const id = IdParam.parse(c.req.param('id'));
  const b = await body(c, z.object({ command: z.enum(['reload', 'restart']) }));
  if (!b.success) return c.json({ error: 'VALIDATION' }, 400);
  const r = await c.env.DB.prepare('UPDATE screens SET command = ? WHERE id = ?').bind(b.data.command, id).run();
  return r.meta.changes === 1 ? c.json({ ok: true }) : c.json({ error: 'NOT_FOUND' }, 404);
});

adminRoutes.post('/screens/:id/replace', async (c) => {
  const id = IdParam.parse(c.req.param('id'));
  const b = await body(c, z.object({ code: z.string().trim().length(6) }));
  if (!b.success) return c.json({ error: 'VALIDATION' }, 400);
  const r = await replaceDevice(c.env.DB, id, b.data.code);
  return r.ok ? c.json(r) : c.json(r, r.error === 'SCREEN_UNKNOWN' ? 404 : 400);
});

/** Owners only. D1 counts the rows of ON DELETE CASCADE in `changes`, so the check is `> 0`. The TV gets 401 on its next poll, forgets its token and shows a new pairing code. */
adminRoutes.delete('/screens/:id', requireOwner, async (c) => {
  const id = IdParam.parse(c.req.param('id'));
  const r = await c.env.DB.prepare('DELETE FROM screens WHERE id = ?').bind(id).run();
  return r.meta.changes > 0 ? c.json({ ok: true }) : c.json({ error: 'NOT_FOUND' }, 404);
});

// ---- pages -----------------------------------------------------------------------------------------------------

/** A new page: two columns for lists and a narrow card column, all empty. */
export const emptyPage = (name: string): PageInput => ({
  name,
  season: 'auto',
  columns: [
    { width: 1, sections: [] },
    { width: 0.64, sections: [] },
    { width: 0.5, px: 456, sections: [] },
  ],
});

interface PageRow {
  id: number;
  name: string;
  draft_json: string;
  published_json: string | null;
  version: number;
  updated_at: number;
}

adminRoutes.get('/pages', async (c) => {
  const rows = (await c.env.DB.prepare('SELECT * FROM pages ORDER BY id').all<PageRow>()).results;
  return c.json(
    rows.map((r) => ({
      id: r.id,
      name: r.name,
      draft: JSON.parse(r.draft_json) as Page,
      /** The published version: what the TVs show. */
      live: r.published_json ? (JSON.parse(r.published_json) as Page) : null,
      version: r.version,
      published: r.published_json !== null,
      dirty: r.draft_json !== r.published_json,
      updatedAt: r.updated_at,
    })),
  );
});

/** A new page: empty, or (owner only) a copy of a ready template, mockup page 1 or 2, with the given name. */
adminRoutes.post('/pages', async (c) => {
  const b = await body(c, z.object({ name: Name, template: z.enum(Object.keys(PAGE_TEMPLATES) as [PageTemplate, ...PageTemplate[]]).optional() }));
  if (!b.success) return c.json({ error: 'VALIDATION' }, 400);
  const { name, template } = b.data;
  if (template && c.get('admin').role !== 'owner') return c.json({ error: 'OWNER_ONLY' }, 403);
  const json = JSON.stringify(Page.parse(template ? { ...templatePage(template), name } : emptyPage(name)));
  const r = await c.env.DB.prepare('INSERT INTO pages (name, draft_json, updated_at) VALUES (?, ?, ?) RETURNING id').bind(b.data.name, json, Date.now()).first<{ id: number }>();
  return c.json({ id: r!.id });
});

/** Saves the draft. The TVs keep the published version until "Опублікувати". */
adminRoutes.put('/pages/:id', async (c) => {
  const id = IdParam.parse(c.req.param('id'));
  const b = await body(c, z.object({ page: Page }));
  if (!b.success) return c.json({ error: 'VALIDATION', issues: b.error.issues.slice(0, 5) }, 400);
  const r = await c.env.DB.prepare('UPDATE pages SET name = ?, draft_json = ?, updated_at = ? WHERE id = ?').bind(b.data.page.name, JSON.stringify(b.data.page), Date.now(), id).run();
  return r.meta.changes === 1 ? c.json({ ok: true }) : c.json({ error: 'NOT_FOUND' }, 404);
});

/**
 * Deletes a page and its history. If TVs show it, it leaves their page lists, and the others move up. A TV whose only
 * page it was shows "no pages" until an admin picks pages for it. The answer names those TVs.
 */
adminRoutes.delete('/pages/:id', async (c) => {
  const id = IdParam.parse(c.req.param('id'));
  const db = c.env.DB;
  const on = (await db.prepare('SELECT s.id, s.name FROM screen_pages sp JOIN screens s ON s.id = sp.screen_id WHERE sp.page_id = ?').bind(id).all<{ id: number; name: string }>()).results;
  const r = await db.batch([
    db.prepare('DELETE FROM screen_pages WHERE page_id = ?').bind(id),
    db.prepare('DELETE FROM page_history WHERE page_id = ?').bind(id),
    db.prepare('DELETE FROM pages WHERE id = ?').bind(id),
  ]);
  if (!r[2]!.meta.changes) return c.json({ error: 'NOT_FOUND' }, 404);
  return c.json({ ok: true, screens: on.map((s) => s.name) });
});

/** Publishes every page whose draft differs from its published version (or only the pages given). */
adminRoutes.post('/publish', async (c) => {
  const b = await body(c, z.object({ pageIds: z.array(z.number().int()).max(50).optional() }));
  if (!b.success) return c.json({ error: 'VALIDATION' }, 400);
  const db = c.env.DB;
  const at = Date.now();
  const by = c.get('admin').telegramId;
  const rows = (await db.prepare('SELECT * FROM pages WHERE published_json IS NULL OR draft_json != published_json').all<PageRow>()).results.filter(
    (r) => !b.data.pageIds || b.data.pageIds.includes(r.id),
  );
  if (rows.length)
    await db.batch(
      rows.flatMap((r) => [
        db.prepare('UPDATE pages SET published_json = draft_json, version = version + 1 WHERE id = ?').bind(r.id),
        db.prepare('INSERT INTO page_history (page_id, version, json, published_at, published_by) VALUES (?, ?, ?, ?, ?)').bind(r.id, r.version + 1, r.draft_json, at, by),
      ]),
    );
  return c.json({ published: rows.map((r) => r.id) });
});

adminRoutes.get('/pages/:id/history', async (c) => {
  const id = IdParam.parse(c.req.param('id'));
  const rows = await c.env.DB.prepare('SELECT version, published_at, published_by FROM page_history WHERE page_id = ? ORDER BY version DESC LIMIT 30')
    .bind(id)
    .all<{ version: number; published_at: number; published_by: number | null }>();
  return c.json(rows.results.map((r) => ({ version: r.version, publishedAt: r.published_at, publishedBy: r.published_by })));
});

/** Puts an old published version into the draft. Publish it to send it to the TVs. */
adminRoutes.post('/pages/:id/rollback', async (c) => {
  const id = IdParam.parse(c.req.param('id'));
  const b = await body(c, z.object({ version: z.number().int().positive() }));
  if (!b.success) return c.json({ error: 'VALIDATION' }, 400);
  const h = await c.env.DB.prepare('SELECT json FROM page_history WHERE page_id = ? AND version = ?').bind(id, b.data.version).first<{ json: string }>();
  if (!h) return c.json({ error: 'NOT_FOUND' }, 404);
  const page = Page.parse(JSON.parse(h.json));
  await c.env.DB.prepare('UPDATE pages SET name = ?, draft_json = ?, updated_at = ? WHERE id = ?').bind(page.name, JSON.stringify(page), Date.now(), id).run();
  return c.json({ ok: true });
});

// ---- settings --------------------------------------------------------------------------------------------------

adminRoutes.get('/settings', async (c) => c.json(await readSettings(c.env.DB)));

/** Category switches and hidden items. They apply to all TVs at once. */
adminRoutes.put('/settings', async (c) => {
  const b = await body(c, BoardSettings);
  if (!b.success) return c.json({ error: 'VALIDATION' }, 400);
  await c.env.DB.prepare("INSERT OR REPLACE INTO settings (key, value_json, updated_at) VALUES ('board', ?, ?)").bind(JSON.stringify(b.data), Date.now()).run();
  return c.json(b.data);
});
