/**
 * The TV project API (Hono), served by Cloudflare Pages Functions at /api/*.
 * This first part: health and the menu proxy. Screens, pairing, pages and admin sign-in come next (plan: build order 4 to 7).
 */
import { Hono } from 'hono';
import { MediaList, Menu } from '../board/menu';

export interface Env {
  DB: D1Database;
  /** The mobile API, for example https://app.barvysta.com.ua. */
  MENU_API_BASE: string;
}

export type AppEnv = { Bindings: Env };

/** How long a menu copy is kept at the edge. The mobile API itself reads Poster at most every 10 minutes. */
const MENU_TTL_S = 60;

/**
 * GET <MENU_API_BASE><path>, validated, kept in the edge cache for MENU_TTL_S.
 * Server to server: the mobile API allows browser (CORS) calls only in development.
 */
async function upstream<T>(env: Env, path: string, schema: { parse: (v: unknown) => T }): Promise<T> {
  const url = env.MENU_API_BASE.replace(/\/+$/, '') + path;
  const cache = (caches as unknown as { default: Cache }).default;
  const key = new Request(url);
  const hit = await cache.match(key);
  if (hit) return schema.parse(await hit.json());
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`upstream ${path}: HTTP ${res.status}`);
  const body = schema.parse(await res.json());
  await cache.put(key, new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json', 'cache-control': `max-age=${MENU_TTL_S}` } }));
  return body;
}

export const app = new Hono<AppEnv>().basePath('/api');

app.get('/health', (c) => c.json({ ok: true }));

app.get('/menu', async (c) => {
  try {
    return c.json(await upstream(c.env, '/v1/menu?lang=uk', Menu));
  } catch (e) {
    return c.json({ error: 'MENU_UNAVAILABLE', detail: String(e) }, 502);
  }
});

app.get('/media', async (c) => {
  try {
    return c.json(await upstream(c.env, '/v1/media/signin', MediaList));
  } catch (e) {
    return c.json({ error: 'MEDIA_UNAVAILABLE', detail: String(e) }, 502);
  }
});
