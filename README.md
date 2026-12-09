# Barvysta TV menu

The menu on the cafe TVs, and the admin site that sets what each TV shows. Prices come from Poster through the mobile app API (`GET https://app.barvysta.com.ua/v1/menu`). This project never holds the Poster token.

Stack: Cloudflare Pages (static admin and display), Pages Functions with Hono (`/api/*`), D1.

## Commands

```powershell
npm install
```

```powershell
npm test
```

```powershell
npm run typecheck
```

```powershell
npm run preview
```

`npm run preview` builds the site and runs it with the API on http://127.0.0.1:8788. Before the first run, apply the D1 schema with `npm run migrate:local`.

## Local work without Telegram

Put `ENVIRONMENT=dev` in `.dev.vars`. This turns on the dev routes, which answer 404 in production:

- `POST /api/dev/seed` puts the 3 mockup pages into an empty database.
- `POST /api/dev/login` signs you in to the admin as an owner. The sign-in page also shows a button for it.
- `POST /api/dev/pair` pairs a TV without the admin.

## Admin sign-in

Owners and administrators of @barvysta_bot sign in through the bot. The bot and its admin list live in the mobile API, so this project calls the mobile API with a shared secret. `src/server/auth.ts` describes the routes that the mobile API must have (`/v1/tv-admin/start`, `/v1/tv-admin/poll`, `/v1/tv-admin/role/:telegramId`). Set the same secret in both projects:

```powershell
npx wrangler pages secret put TV_ADMIN_SECRET
```

With the secret, the TVs also read `GET /v1/tv/menu` from the mobile API (`apps/api/src/tv/routes.ts` in BarvystaBarystaMobile). That menu has the seasonal categories that are out of their dates, with `shown: false`, so a page can show a fixed season. If the secret is not set, or the route fails, the TVs use the public menu `GET /v1/menu`.

## Production

The site is the Cloudflare Pages project `barvysta-tv` (https://barvysta-tv.pages.dev, custom domain `tv.barvysta.com.ua`) with the D1 database `barvysta-tv`. The domain needs a CNAME record `tv` → `barvysta-tv.pages.dev` at the DNS of `barvysta.com.ua` (Netlify).

To deploy, run these commands from this folder. Apply new migrations first:

```powershell
npx wrangler d1 migrations apply DB --remote
```

```powershell
npm run build
```

```powershell
npx wrangler pages deploy dist --project-name barvysta-tv --branch main
```

A change to a Pages secret (`TV_ADMIN_SECRET`) applies only to the deployments made after it, so deploy again after you set it.

## Layout

- `src/board/`: the menu logic that the display, the admin preview and the tests share. `resolve.ts` turns a page and the menu into what the TV draws.
- `src/server/app.ts`: the API. `functions/api/[[route]].ts` serves it at `/api/*`. `auth.ts` is the admin sign-in, `admin.ts` the admin API, `screens.ts` the TV pairing, poll and bundles.
- `src/display/`: the TV page at `/s`.
- `src/admin/`: the admin site at `/admin`.
- `migrations/`: the D1 schema.
- `design/mockup/`: the approved mockup (design canvas source).
- `test/fixtures/menu.json`: the live menu of 2026-12-07, used by the tests.
