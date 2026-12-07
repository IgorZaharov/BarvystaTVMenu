/**
 * The TV project API (Hono), served by Cloudflare Pages Functions:
 * /api/* (functions/api/[[route]].ts) and /bundle/* (functions/bundle/[[route]].ts).
 * Admin routes with Telegram sign-in come next (plan: build order step 7).
 */
import { Hono } from 'hono';
import { MediaList, Menu } from '../board/menu';
import { devRoutes } from './dev';
import type { AppEnv } from './env';
import { bundleRoutes, screenRoutes } from './screens';
import { upstream } from './util';

export type { AppEnv, Env } from './env';

export const app = new Hono<AppEnv>();

app.get('/api/health', (c) => c.json({ ok: true }));

app.get('/api/menu', async (c) => {
  try {
    return c.json(await upstream(c.env.MENU_API_BASE, '/v1/menu?lang=uk', Menu));
  } catch (e) {
    return c.json({ error: 'MENU_UNAVAILABLE', detail: String(e) }, 502);
  }
});

app.get('/api/media', async (c) => {
  try {
    return c.json(await upstream(c.env.MENU_API_BASE, '/v1/media/signin', MediaList));
  } catch (e) {
    return c.json({ error: 'MEDIA_UNAVAILABLE', detail: String(e) }, 502);
  }
});

app.route('/api', screenRoutes);
app.route('/api/dev', devRoutes);
app.route('/bundle', bundleRoutes);
