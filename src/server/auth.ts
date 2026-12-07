/**
 * Admin sign-in through @barvysta_bot (plan: "Admin sign-in through Telegram").
 *
 * The bot and its list of owners and administrators live in the mobile API. This project calls these routes of the
 * mobile API, server to server, with the header `x-tv-admin-secret: <TV_ADMIN_SECRET>`:
 *
 *   POST /v1/tv-admin/start                  → { nonce: "a_…", url: "https://t.me/barvysta_bot?start=a_…", expiresIn: 600 }
 *   POST /v1/tv-admin/poll { nonce }         → { status: "pending" }
 *                                            | { status: "rejected", reason: "NOT_ADMIN" | "DENIED" | "EXPIRED" }
 *                                            | { status: "confirmed", telegramId: number, role: "owner" | "admin" }
 *                                              (a confirmed nonce is answered once, then it is "EXPIRED")
 *   GET  /v1/tv-admin/role/:telegramId       → { role: "owner" | "admin" | null }
 *
 * Flow: the browser calls /api/auth/start, which keeps the nonce in an HttpOnly cookie and opens the bot link.
 * The person presses "Підтвердити" in the bot. The browser polls /api/auth/poll; on "confirmed" the server
 * creates a 12-hour session (only a hash of its id is stored) and sets the session cookie.
 * Every 5 minutes a request checks the role again, so /removeadmin in the bot ends the session.
 */
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';
import { z } from 'zod';
import type { Admin, AppEnv, Env, Role } from './env';
import { randomToken, sha256Hex } from './util';

export const SESSION_COOKIE = 'bv_admin';
const LOGIN_COOKIE = 'bv_login';
const SESSION_MS = 12 * 60 * 60 * 1000;
export const ROLE_CHECK_MS = 5 * 60 * 1000;

const RoleSchema = z.enum(['owner', 'admin']);
const StartReply = z.object({ nonce: z.string().min(8).max(100), url: z.string().url(), expiresIn: z.number().int().positive() });
const PollReply = z.discriminatedUnion('status', [
  z.object({ status: z.literal('pending') }),
  z.object({ status: z.literal('rejected'), reason: z.string() }),
  z.object({ status: z.literal('confirmed'), telegramId: z.number().int(), role: RoleSchema }),
]);
const RoleReply = z.object({ role: RoleSchema.nullable() });

/** A call to the mobile API's tv-admin routes. Throws when the secret is missing or the call fails. */
async function mobile<T>(env: Env, path: string, schema: { parse: (v: unknown) => T }, body?: unknown): Promise<T> {
  if (!env.TV_ADMIN_SECRET) throw new Error('TV_ADMIN_SECRET is not set');
  const res = await fetch(env.MENU_API_BASE.replace(/\/+$/, '') + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json', 'x-tv-admin-secret': env.TV_ADMIN_SECRET },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`mobile ${path}: HTTP ${res.status}`);
  return schema.parse(await res.json());
}

const secure = (c: Context) => new URL(c.req.url).protocol === 'https:';

// ---- sessions --------------------------------------------------------------------------------------------------

export async function createSession(db: D1Database, admin: Admin, at = Date.now()): Promise<string> {
  const token = randomToken();
  await db.batch([
    db.prepare('DELETE FROM admin_sessions WHERE expires_at <= ?').bind(at),
    db.prepare('INSERT INTO admin_sessions (id_hash, telegram_id, role, expires_at, role_checked_at) VALUES (?, ?, ?, ?, ?)').bind(await sha256Hex(token), admin.telegramId, admin.role, at + SESSION_MS, at),
  ]);
  return token;
}

export function setSessionCookie(c: Context, token: string): void {
  setCookie(c, SESSION_COOKIE, token, { httpOnly: true, secure: secure(c), sameSite: 'Lax', path: '/', maxAge: SESSION_MS / 1000 });
}

/** The admin of a session token, with the role checked again at most every 5 minutes. */
export async function adminOf(env: Env, token: string | undefined, at = Date.now()): Promise<Admin | null> {
  if (!token) return null;
  const hash = await sha256Hex(token);
  const row = await env.DB.prepare('SELECT telegram_id, role, expires_at, role_checked_at FROM admin_sessions WHERE id_hash = ?')
    .bind(hash)
    .first<{ telegram_id: number; role: Role; expires_at: number; role_checked_at: number }>();
  if (!row) return null;
  const end = () => env.DB.prepare('DELETE FROM admin_sessions WHERE id_hash = ?').bind(hash).run();
  if (row.expires_at <= at) return (await end(), null);
  let role = row.role;
  if (env.TV_ADMIN_SECRET && at - row.role_checked_at > ROLE_CHECK_MS) {
    let fresh: Role | null | undefined;
    try {
      fresh = (await mobile(env, `/v1/tv-admin/role/${row.telegram_id}`, RoleReply)).role;
    } catch {
      // The mobile API is down: keep the role until the next check. The session still ends after 12 hours.
    }
    if (fresh === null) return (await end(), null);
    if (fresh) {
      role = fresh;
      await env.DB.prepare('UPDATE admin_sessions SET role = ?, role_checked_at = ? WHERE id_hash = ?').bind(role, at, hash).run();
    }
  }
  return { telegramId: row.telegram_id, role };
}

/**
 * Requests that change something must come from this site (the Origin header), so another site cannot use the
 * admin's cookie. SameSite=Lax already blocks most of that; this check covers the rest.
 */
export const sameOrigin = createMiddleware<AppEnv>(async (c, next) => {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && c.req.header('origin') !== new URL(c.req.url).origin) return c.json({ error: 'BAD_ORIGIN' }, 403);
  await next();
});

export const requireAdmin = createMiddleware<AppEnv>(async (c, next) => {
  const admin = await adminOf(c.env, getCookie(c, SESSION_COOKIE));
  if (!admin) return c.json({ error: 'SIGNED_OUT' }, 401);
  c.set('admin', admin);
  await next();
});

export const requireOwner = createMiddleware<AppEnv>(async (c, next) => {
  if (c.get('admin').role !== 'owner') return c.json({ error: 'OWNER_ONLY' }, 403);
  await next();
});

// ---- routes ----------------------------------------------------------------------------------------------------

export const authRoutes = new Hono<AppEnv>();

authRoutes.use('*', sameOrigin);

authRoutes.get('/me', async (c) => {
  const admin = await adminOf(c.env, getCookie(c, SESSION_COOKIE));
  if (admin) return c.json(admin);
  return c.json({ error: 'SIGNED_OUT', telegram: !!c.env.TV_ADMIN_SECRET, dev: c.env.ENVIRONMENT === 'dev' }, 401);
});

authRoutes.post('/start', async (c) => {
  let r: z.infer<typeof StartReply>;
  try {
    r = await mobile(c.env, '/v1/tv-admin/start', StartReply, {});
  } catch {
    return c.json({ error: 'BOT_UNAVAILABLE' }, 503);
  }
  setCookie(c, LOGIN_COOKIE, r.nonce, { httpOnly: true, secure: secure(c), sameSite: 'Lax', path: '/api/auth', maxAge: r.expiresIn });
  return c.json({ url: r.url, expiresIn: r.expiresIn });
});

authRoutes.post('/poll', async (c) => {
  const nonce = getCookie(c, LOGIN_COOKIE);
  if (!nonce) return c.json({ status: 'rejected', reason: 'EXPIRED' });
  let r: z.infer<typeof PollReply>;
  try {
    r = await mobile(c.env, '/v1/tv-admin/poll', PollReply, { nonce });
  } catch {
    return c.json({ status: 'pending' });
  }
  if (r.status === 'pending') return c.json(r);
  deleteCookie(c, LOGIN_COOKIE, { path: '/api/auth' });
  if (r.status === 'rejected') return c.json(r);
  const admin: Admin = { telegramId: r.telegramId, role: r.role };
  setSessionCookie(c, await createSession(c.env.DB, admin));
  return c.json({ status: 'confirmed', ...admin });
});

authRoutes.post('/logout', async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) await c.env.DB.prepare('DELETE FROM admin_sessions WHERE id_hash = ?').bind(await sha256Hex(token)).run();
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
  return c.json({ ok: true });
});
