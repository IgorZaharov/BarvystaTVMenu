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

## Layout

- `src/board/`: the menu logic that the display, the admin preview and the tests share. `resolve.ts` turns a page and the menu into what the TV draws.
- `src/server/app.ts`: the API. `functions/api/[[route]].ts` serves it at `/api/*`.
- `src/display/`: the TV page at `/s`.
- `src/admin/`: the admin site at `/admin`.
- `migrations/`: the D1 schema.
- `design/mockup/`: the approved mockup (design canvas source).
- `test/fixtures/menu.json`: the live menu of 2026-12-07, used by the tests.
