// Every /api/* request goes to the Hono app in src/server/app.ts.
import { handle } from 'hono/cloudflare-pages';
import { app } from '../../src/server/app';

export const onRequest = handle(app);
