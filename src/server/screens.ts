/**
 * TVs: pairing, the device token, the poll, and bundles.
 *
 * Pairing: a new TV asks for a code (`/api/pair/start`) and shows it. An admin enters the code with a name and pages
 * (`pairScreen`, called by the admin API). The TV polls `/api/pair/poll` and gets its device token once.
 * The token is stored only as a SHA-256 hash.
 *
 * Poll: every 15 s the TV sends its status to `/api/screen/poll` and gets the hash of its current bundle and a command.
 * A bundle (see src/board/bundle.ts) is served at /bundle/<hash>.json, so the TV can keep it offline.
 */
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { Bundle } from '../board/bundle';
import { MediaList, Menu } from '../board/menu';
import { BoardSettings, Page } from '../board/types';
import type { AppEnv, Env } from './env';
import { randomCode, randomToken, sha256Hex, upstream } from './util';

export const PAIRING_TTL_MS = 15 * 60 * 1000;
const BUNDLE_KEEP_MS = 7 * 24 * 60 * 60 * 1000;

const now = () => Date.now();

// ---- pairing ---------------------------------------------------------------------------------------------------

export async function startPairing(db: D1Database, deviceId: string, at = now()): Promise<{ code: string; expiresAt: number }> {
  const open = await db
    .prepare('SELECT code, expires_at FROM pairings WHERE device_id = ? AND screen_id IS NULL AND expires_at > ? ORDER BY expires_at DESC LIMIT 1')
    .bind(deviceId, at)
    .first<{ code: string; expires_at: number }>();
  if (open) return { code: open.code, expiresAt: open.expires_at };
  await db.prepare('DELETE FROM pairings WHERE expires_at <= ?').bind(at).run();
  for (let i = 0; i < 5; i++) {
    const code = randomCode();
    const expiresAt = at + PAIRING_TTL_MS;
    const r = await db.prepare('INSERT OR IGNORE INTO pairings (code, device_id, expires_at) VALUES (?, ?, ?)').bind(code, deviceId, expiresAt).run();
    if (r.meta.changes === 1) return { code, expiresAt };
  }
  throw new Error('no free pairing code');
}

/** The rows of a TV's page list, in order. `times[i]`: the own time of page i in seconds, or null for the TV's default. */
export const screenPageInserts = (db: D1Database, screenId: number, pageIds: number[], times?: (number | null)[]) =>
  pageIds.map((pageId, i) =>
    db.prepare('INSERT INTO screen_pages (screen_id, page_id, position, seconds) VALUES (?, ?, ?, ?)').bind(screenId, pageId, i, times?.[i] ?? null),
  );

export type PairResult = { ok: true; screenId: number } | { ok: false; error: 'CODE_UNKNOWN' | 'CODE_EXPIRED' | 'PAGE_UNKNOWN' };

/** Admin entered a code: create the TV with its pages, and leave a one-time token for the TV to pick up. */
export async function pairScreen(
  db: D1Database,
  input: { code: string; name: string; pageIds: number[]; pageSeconds: number; pageTimes?: (number | null)[] },
  at = now(),
): Promise<PairResult> {
  const code = input.code.trim().toUpperCase();
  const p = await db.prepare('SELECT device_id, expires_at, screen_id FROM pairings WHERE code = ?').bind(code).first<{ device_id: string; expires_at: number; screen_id: number | null }>();
  if (!p || p.screen_id !== null) return { ok: false, error: 'CODE_UNKNOWN' };
  if (p.expires_at <= at) return { ok: false, error: 'CODE_EXPIRED' };
  if (!input.pageIds.length) return { ok: false, error: 'PAGE_UNKNOWN' };
  const known = await db.prepare(`SELECT COUNT(*) AS n FROM pages WHERE id IN (${input.pageIds.map(() => '?').join(',')})`).bind(...input.pageIds).first<{ n: number }>();
  if (!known || known.n !== new Set(input.pageIds).size) return { ok: false, error: 'PAGE_UNKNOWN' };

  const token = randomToken();
  const hash = await sha256Hex(token);
  const screen = await db
    .prepare('INSERT INTO screens (name, device_id, device_token_hash, page_seconds, paired_at, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id')
    .bind(input.name, p.device_id, hash, input.pageSeconds, at, at)
    .first<{ id: number }>();
  const id = screen!.id;
  await db.batch([
    ...screenPageInserts(db, id, input.pageIds, input.pageTimes),
    db.prepare('UPDATE pairings SET screen_id = ?, token = ? WHERE code = ?').bind(id, token, code),
  ]);
  return { ok: true, screenId: id };
}

/**
 * "Замінити пристрій": a new box takes the place of a TV, with the same name and pages. The old box loses its token,
 * gets 401 on its next poll and shows a pairing code.
 */
export async function replaceDevice(db: D1Database, screenId: number, rawCode: string, at = now()): Promise<{ ok: true } | { ok: false; error: 'CODE_UNKNOWN' | 'CODE_EXPIRED' | 'SCREEN_UNKNOWN' }> {
  const code = rawCode.trim().toUpperCase();
  const p = await db.prepare('SELECT device_id, expires_at, screen_id FROM pairings WHERE code = ?').bind(code).first<{ device_id: string; expires_at: number; screen_id: number | null }>();
  if (!p || p.screen_id !== null) return { ok: false, error: 'CODE_UNKNOWN' };
  if (p.expires_at <= at) return { ok: false, error: 'CODE_EXPIRED' };
  const token = randomToken();
  const r = await db
    .prepare('UPDATE screens SET device_id = ?, device_token_hash = ?, paired_at = ?, last_seen = NULL, last_version = NULL, app_version = NULL, resolution = NULL, offline_status = NULL, command = NULL WHERE id = ?')
    .bind(p.device_id, await sha256Hex(token), at, screenId)
    .run();
  if (r.meta.changes !== 1) return { ok: false, error: 'SCREEN_UNKNOWN' };
  await db.prepare('UPDATE pairings SET screen_id = ?, token = ? WHERE code = ?').bind(screenId, token, code).run();
  return { ok: true };
}

/** The TV asks whether its code was entered. The token is handed out once and then deleted. */
export async function pollPairing(db: D1Database, code: string, deviceId: string, at = now()): Promise<{ status: 'pending' | 'expired' } | { status: 'paired'; token: string }> {
  const p = await db.prepare('SELECT expires_at, screen_id, token FROM pairings WHERE code = ? AND device_id = ?').bind(code, deviceId).first<{ expires_at: number; screen_id: number | null; token: string | null }>();
  if (!p) return { status: 'expired' };
  if (p.screen_id !== null && p.token) {
    await db.prepare('DELETE FROM pairings WHERE code = ?').bind(code).run();
    return { status: 'paired', token: p.token };
  }
  return p.expires_at > at ? { status: 'pending' } : { status: 'expired' };
}

// ---- device token ----------------------------------------------------------------------------------------------

export interface ScreenRow {
  id: number;
  name: string;
  page_seconds: number;
  command: string | null;
  bundle_hash: string | null;
}

export async function screenByToken(db: D1Database, token: string): Promise<ScreenRow | null> {
  if (!token) return null;
  return db.prepare('SELECT id, name, page_seconds, command, bundle_hash FROM screens WHERE device_token_hash = ?').bind(await sha256Hex(token)).first<ScreenRow>();
}

// ---- menu ------------------------------------------------------------------------------------------------------

/**
 * The menu for the TVs. With TV_ADMIN_SECRET: the TV menu of the mobile API (`/v1/tv/menu`), which also has the
 * seasonal categories that are out of their dates (`shown: false`), so a page can show a fixed season.
 * Without the secret, or if that route fails (not deployed yet): the public menu.
 */
export async function fetchMenu(env: Env): Promise<Menu> {
  if (env.TV_ADMIN_SECRET) {
    try {
      return await upstream(env.MENU_API_BASE, '/v1/tv/menu?lang=uk', Menu, { 'x-tv-admin-secret': env.TV_ADMIN_SECRET });
    } catch {
      // Fall back to the public menu.
    }
  }
  return upstream(env.MENU_API_BASE, '/v1/menu?lang=uk', Menu);
}

export const fetchMedia = (env: Env): Promise<MediaList> => upstream(env.MENU_API_BASE, '/v1/media/signin', MediaList);

// ---- bundles ---------------------------------------------------------------------------------------------------

export async function readSettings(db: D1Database): Promise<BoardSettings> {
  const r = await db.prepare("SELECT value_json FROM settings WHERE key = 'board'").first<{ value_json: string }>();
  return BoardSettings.parse(r ? JSON.parse(r.value_json) : {});
}

/** Builds the bundle of one TV from its published pages, the settings, the menu and the media list. */
export async function buildBundle(env: Env, screen: ScreenRow): Promise<Bundle> {
  const rows = (
    await env.DB.prepare(
      'SELECT p.id, p.version, p.published_json, sp.seconds FROM screen_pages sp JOIN pages p ON p.id = sp.page_id WHERE sp.screen_id = ? AND p.published_json IS NOT NULL ORDER BY sp.position',
    )
      .bind(screen.id)
      .all<{ id: number; version: number; published_json: string; seconds: number | null }>()
  ).results;
  const [settings, menu, media] = await Promise.all([
    readSettings(env.DB),
    fetchMenu(env),
    // A video card without the media list shows nothing; the menu still works.
    fetchMedia(env).catch(() => null),
  ]);
  return {
    screen: { id: screen.id, name: screen.name, pageSeconds: screen.page_seconds },
    pages: rows.map((r) => ({ id: r.id, version: r.version, seconds: r.seconds, page: Page.parse(JSON.parse(r.published_json)) })),
    settings,
    menu,
    media,
  };
}

/** Saves the bundle under its content hash (once) and returns the hash. */
export async function storeBundle(db: D1Database, bundle: Bundle, at = now()): Promise<string> {
  const json = JSON.stringify(bundle);
  const hash = (await sha256Hex(json)).slice(0, 32);
  await db.prepare('INSERT OR IGNORE INTO bundles (hash, json, created_at) VALUES (?, ?, ?)').bind(hash, json, at).run();
  return hash;
}

export async function pruneBundles(db: D1Database, at = now()): Promise<void> {
  await db.prepare('DELETE FROM bundles WHERE created_at < ? AND hash NOT IN (SELECT bundle_hash FROM screens WHERE bundle_hash IS NOT NULL)').bind(at - BUNDLE_KEEP_MS).run();
}

// ---- routes ----------------------------------------------------------------------------------------------------

const DeviceId = z.string().min(8).max(80);
const Status = z.object({
  version: z.string().max(64).nullable().optional(),
  appVersion: z.string().max(32).nullable().optional(),
  resolution: z.string().max(32).nullable().optional(),
  offline: z.object({ ready: z.boolean(), bytes: z.number(), missing: z.number().int() }).nullable().optional(),
});

const bearer = (c: Context<AppEnv>) => (c.req.header('authorization') ?? '').replace(/^Bearer\s+/i, '');

export const screenRoutes = new Hono<AppEnv>();

screenRoutes.post('/pair/start', async (c) => {
  const body = z.object({ deviceId: DeviceId }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: 'VALIDATION' }, 400);
  return c.json(await startPairing(c.env.DB, body.data.deviceId));
});

screenRoutes.post('/pair/poll', async (c) => {
  const body = z.object({ code: z.string().length(6), deviceId: DeviceId }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: 'VALIDATION' }, 400);
  return c.json(await pollPairing(c.env.DB, body.data.code.toUpperCase(), body.data.deviceId));
});

screenRoutes.post('/screen/poll', async (c) => {
  const screen = await screenByToken(c.env.DB, bearer(c));
  if (!screen) return c.json({ error: 'UNPAIRED' }, 401);
  const status = Status.safeParse(await c.req.json().catch(() => ({})));
  const s = status.success ? status.data : {};
  let hash = screen.bundle_hash;
  try {
    hash = await storeBundle(c.env.DB, await buildBundle(c.env, screen));
  } catch {
    // The menu API is down: the TV keeps its last bundle.
  }
  await c.env.DB.prepare(
    'UPDATE screens SET last_seen = ?, last_version = ?, app_version = COALESCE(?, app_version), resolution = COALESCE(?, resolution), offline_status = ?, bundle_hash = ?, command = NULL WHERE id = ?',
  )
    .bind(now(), s.version ?? null, s.appVersion ?? null, s.resolution ?? null, s.offline ? JSON.stringify(s.offline) : null, hash, screen.id)
    .run();
  return c.json({ bundle: hash, command: screen.command });
});

/** Public and unchanging: the name is the content hash. */
export const bundleRoutes = new Hono<AppEnv>();

bundleRoutes.get('/:file{[0-9a-f]{32}\\.json}', async (c) => {
  const hash = c.req.param('file').slice(0, 32);
  const r = await c.env.DB.prepare('SELECT json FROM bundles WHERE hash = ?').bind(hash).first<{ json: string }>();
  if (!r) return c.json({ error: 'NOT_FOUND' }, 404);
  return c.body(r.json, 200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=31536000, immutable' });
});
