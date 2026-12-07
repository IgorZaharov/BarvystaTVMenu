// /bundle/<hash>.json: what one TV shows, kept by the TV for offline work (src/server/screens.ts).
import { handle } from 'hono/cloudflare-pages';
import { app } from '../../src/server/app';

export const onRequest = handle(app);
