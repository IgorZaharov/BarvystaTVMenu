/**
 * The TV project API (Hono), served by Cloudflare Pages Functions:
 * /api/* (functions/api/[[route]].ts) and /bundle/* (functions/bundle/[[route]].ts).
 * /api/auth: admin sign-in through Telegram; /api/admin: the admin API; /api/pair and /api/screen: the TVs.
 */
import { Hono } from 'hono';
import { adminRoutes } from './admin';
import { authRoutes } from './auth';
import { devRoutes } from './dev';
import type { AppEnv } from './env';
import { bundleRoutes, fetchMedia, fetchMenu, screenRoutes } from './screens';

export type { Admin, AppEnv, Env } from './env';

export const app = new Hono<AppEnv>();

app.get('/api/health', (c) => c.json({ ok: true }));

app.get('/api/menu', async (c) => {
  try {
    return c.json(await fetchMenu(c.env));
  } catch (e) {
    return c.json({ error: 'MENU_UNAVAILABLE', detail: String(e) }, 502);
  }
});

app.get('/api/media', async (c) => {
  try {
    return c.json(await fetchMedia(c.env));
  } catch (e) {
    return c.json({ error: 'MEDIA_UNAVAILABLE', detail: String(e) }, 502);
  }
});

app.route('/api/auth', authRoutes);
app.route('/api/admin', adminRoutes);
app.route('/api', screenRoutes);
app.route('/api/dev', devRoutes);
app.route('/bundle', bundleRoutes);
