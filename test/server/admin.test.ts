import { env } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../src/server/app';
import { createSession, ROLE_CHECK_MS } from '../../src/server/auth';
import { startPairing } from '../../src/server/screens';
import menu from '../fixtures/menu.json';

const SECRET = 'test-secret';
const withSecret = { ...env, TV_ADMIN_SECRET: SECRET };

/** What the mocked mobile API answers to /v1/tv-admin/poll and /v1/tv-admin/role. */
let pollReply: unknown = { status: 'pending' };
let roleReply: unknown = { role: 'admin' };
const mobileCalls: { url: string; secret: string | null; body: unknown }[] = [];

beforeEach(() => {
  pollReply = { status: 'pending' };
  roleReply = { role: 'admin' };
  mobileCalls.length = 0;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const headers = new Headers(init?.headers);
    if (url.startsWith('https://menu.test/v1/tv-admin/')) {
      mobileCalls.push({ url, secret: headers.get('x-tv-admin-secret'), body: init?.body ? JSON.parse(String(init.body)) : null });
      if (url.endsWith('/start')) return Response.json({ nonce: 'a_nonce123456', url: 'https://t.me/barvysta_bot?start=a_nonce123456', expiresIn: 600 });
      if (url.endsWith('/poll')) return Response.json(pollReply);
      if (url.includes('/role/')) return Response.json(roleReply);
    }
    if (url === 'https://menu.test/v1/menu?lang=uk') return Response.json(menu);
    if (url === 'https://menu.test/v1/tv/menu?lang=uk') return new Response('not found', { status: 404 });
    if (url === 'https://menu.test/v1/media/signin') return Response.json({ version: 'm', videos: [] });
    throw new Error('unexpected fetch ' + url);
  });
});
afterEach(() => vi.restoreAllMocks());

interface Req {
  method?: string;
  body?: unknown;
  cookie?: string;
  origin?: string | null;
  bindings?: typeof env;
}

const req = (path: string, r: Req = {}) => {
  const headers: Record<string, string> = {};
  if (r.origin !== null) headers.origin = r.origin ?? 'http://localhost';
  if (r.cookie) headers.cookie = r.cookie;
  if (r.body !== undefined) headers['content-type'] = 'application/json';
  return app.request(path, { method: r.method ?? (r.body !== undefined ? 'POST' : 'GET'), headers, body: r.body === undefined ? undefined : JSON.stringify(r.body) }, r.bindings ?? env);
};

/** name=value pairs of the Set-Cookie headers, ready for a Cookie header. */
const cookiesOf = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0]!)
    .join('; ');

async function signIn(role: 'owner' | 'admin' = 'owner', at = Date.now()) {
  return 'bv_admin=' + (await createSession(env.DB, { telegramId: role === 'owner' ? 111 : 222, role }, at));
}

/** Three new pages, made through the admin API. */
async function seed() {
  const cookie = await signIn();
  const ids: number[] = [];
  for (const name of ['A', 'B', 'C']) ids.push(((await (await req('/api/admin/pages', { body: { name }, cookie })).json()) as { id: number }).id);
  return ids;
}

describe('sign-in', () => {
  it('keeps the admin API closed without a session', async () => {
    expect((await req('/api/admin/screens')).status).toBe(401);
    const me = await req('/api/auth/me');
    expect(me.status).toBe(401);
    expect(await me.json()).toMatchObject({ telegram: false, dev: true });
  });

  it('signs in through the bot: start, pending, confirmed', async () => {
    const start = await req('/api/auth/start', { body: {}, bindings: withSecret });
    expect(await start.json()).toEqual({ url: 'https://t.me/barvysta_bot?start=a_nonce123456', expiresIn: 600 });
    const login = cookiesOf(start);
    expect(login).toBe('bv_login=a_nonce123456');
    expect(start.headers.getSetCookie()[0]).toMatch(/HttpOnly/i);

    expect(await (await req('/api/auth/poll', { body: {}, cookie: login, bindings: withSecret })).json()).toEqual({ status: 'pending' });
    pollReply = { status: 'confirmed', telegramId: 555, role: 'admin' };
    const done = await req('/api/auth/poll', { body: {}, cookie: login, bindings: withSecret });
    expect(await done.json()).toEqual({ status: 'confirmed', telegramId: 555, role: 'admin' });
    const session = cookiesOf(done)
      .split('; ')
      .find((c) => c.startsWith('bv_admin='))!;
    expect(session.length).toBeGreaterThan(40);

    expect(mobileCalls.every((m) => m.secret === SECRET)).toBe(true);
    expect(mobileCalls.at(-1)!.body).toEqual({ nonce: 'a_nonce123456' });
    expect(await (await req('/api/auth/me', { cookie: session, bindings: withSecret })).json()).toEqual({ telegramId: 555, role: 'admin' });
    expect((await req('/api/admin/screens', { cookie: session, bindings: withSecret })).status).toBe(200);

    await req('/api/auth/logout', { body: {}, cookie: session, bindings: withSecret });
    expect((await req('/api/admin/screens', { cookie: session, bindings: withSecret })).status).toBe(401);
  });

  it('creates no session when the bot says no', async () => {
    pollReply = { status: 'rejected', reason: 'NOT_ADMIN' };
    const r = await req('/api/auth/poll', { body: {}, cookie: 'bv_login=a_nonce123456', bindings: withSecret });
    expect(await r.json()).toEqual({ status: 'rejected', reason: 'NOT_ADMIN' });
    expect(r.headers.getSetCookie().some((c) => c.startsWith('bv_admin=') && !c.startsWith('bv_admin=;'))).toBe(false);
  });

  it('ends the session when the bot removed the admin (role check every 5 minutes)', async () => {
    const cookie = await signIn('admin', Date.now() - ROLE_CHECK_MS - 1000);
    roleReply = { role: null };
    expect((await req('/api/admin/screens', { cookie, bindings: withSecret })).status).toBe(401);
    expect(mobileCalls.some((m) => m.url.endsWith('/role/222'))).toBe(true);
  });

  it('refuses a change from another site', async () => {
    const cookie = await signIn();
    expect((await req('/api/admin/pages', { body: { name: 'x' }, cookie, origin: 'https://evil.test' })).status).toBe(403);
    expect((await req('/api/admin/pages', { body: { name: 'x' }, cookie, origin: null })).status).toBe(403);
  });
});

describe('pages', () => {
  it('makes a page from a template: owner only, a full copy of mockup page 1 or 2', async () => {
    type P = { id: number; name: string; draft: { name: string; columns: { sections: { id: string; type: string }[] }[] } };
    const owner = await signIn('owner');
    const all = async () => (await (await req('/api/admin/pages', { cookie: owner })).json()) as P[];
    for (const [template, name, first] of [
      ['coffee', 'Кава', ['sizes', 'list', 'note']],
      ['season', 'Сезонне, чай, їжа', ['season', 'note']],
    ] as const) {
      const r = await req('/api/admin/pages', { body: { name, template }, cookie: owner });
      expect(r.status).toBe(200);
      const { id } = (await r.json()) as { id: number };
      const p = (await all()).find((x) => x.id === id)!;
      expect(p.name).toBe(name);
      expect(p.draft.columns).toHaveLength(3);
      expect(p.draft.columns[0]!.sections.map((s) => s.type)).toEqual(first);
    }
    // The template does not set the name: the admin's name wins.
    const { id } = (await (await req('/api/admin/pages', { body: { name: 'Кава 2', template: 'coffee' }, cookie: owner })).json()) as { id: number };
    expect((await all()).find((x) => x.id === id)!.draft.name).toBe('Кава 2');

    const admin = await signIn('admin');
    expect((await req('/api/admin/pages', { body: { name: 'x', template: 'coffee' }, cookie: admin })).status).toBe(403);
    expect((await req('/api/admin/pages', { body: { name: 'x', template: 'nope' }, cookie: owner })).status).toBe(400);
    expect((await req('/api/admin/pages', { body: { name: 'x' }, cookie: admin })).status).toBe(200);
  });

  it('edits a draft and publishes it with history and rollback', async () => {
    const cookie = await signIn();
    const { id } = (await (await req('/api/admin/pages', { body: { name: 'Нова' }, cookie })).json()) as { id: number };
    type P = { id: number; name: string; dirty: boolean; version: number; draft: { name: string; columns: { sections: unknown[] }[] } };
    const one = async () => ((await (await req('/api/admin/pages', { cookie })).json()) as P[]).find((p) => p.id === id)!;
    expect(await one()).toMatchObject({ name: 'Нова', dirty: true, version: 0 });

    const page = (await one()).draft;
    page.name = 'Банер';
    page.columns[0]!.sections.push({ id: 'b1', type: 'banner', title: 'Привіт', text: 'app.barvysta.com.ua' });
    expect((await req(`/api/admin/pages/${id}`, { method: 'PUT', body: { page }, cookie })).status).toBe(200);
    // Two cards with one id: refused.
    const bad = structuredClone(page);
    bad.columns[1]!.sections.push({ id: 'b1', type: 'banner', title: 'x', text: '' });
    expect((await req(`/api/admin/pages/${id}`, { method: 'PUT', body: { page: bad }, cookie })).status).toBe(400);

    expect(await (await req('/api/admin/publish', { body: { pageIds: [id] }, cookie })).json()).toEqual({ published: [id] });
    expect(await one()).toMatchObject({ name: 'Банер', dirty: false, version: 1 });

    page.name = 'Банер 2';
    await req(`/api/admin/pages/${id}`, { method: 'PUT', body: { page }, cookie });
    await req('/api/admin/publish', { body: { pageIds: [id] }, cookie });
    const history = (await (await req(`/api/admin/pages/${id}/history`, { cookie })).json()) as { version: number; publishedBy: number }[];
    expect(history.map((h) => h.version)).toEqual([2, 1]);
    expect(history[0]!.publishedBy).toBe(111);

    await req(`/api/admin/pages/${id}/rollback`, { body: { version: 1 }, cookie });
    expect(await one()).toMatchObject({ name: 'Банер', dirty: true, version: 2 });
  });

  it('deletes a page that TVs show: it leaves their lists, and the answer names them', async () => {
    const cookie = await signIn();
    const ids = await seed();
    const { code } = await startPairing(env.DB, 'device-del-0001');
    const { screenId } = (await (await req('/api/admin/screens', { body: { code, name: 'TV 9', pageIds: [ids[0], ids[1]], pageSeconds: 30 }, cookie })).json()) as { screenId: number };
    await req('/api/admin/publish', { cookie, body: {} });
    const r = await req(`/api/admin/pages/${ids[0]}`, { method: 'DELETE', cookie });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, screens: ['TV 9'] });
    type S = { id: number; pageIds: number[] };
    const list = (await (await req('/api/admin/screens', { cookie })).json()) as { screens: S[] };
    expect(list.screens.find((s) => s.id === screenId)!.pageIds).toEqual([ids[1]]);
    expect(((await (await req('/api/admin/pages', { cookie })).json()) as { id: number }[]).map((p) => p.id)).not.toContain(ids[0]);
    expect((await req(`/api/admin/pages/${ids[0]}`, { method: 'DELETE', cookie })).status).toBe(404);
    // A page no TV shows: the list of TVs is empty.
    expect(await (await req(`/api/admin/pages/${ids[2]}`, { method: 'DELETE', cookie })).json()).toEqual({ ok: true, screens: [] });
  });
});

describe('TVs', () => {
  const tvPoll = (token: string, version: string | null = null) =>
    app.request('/api/screen/poll', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify({ version }) }, env);
  const pairPoll = async (code: string, deviceId: string) =>
    (await (await app.request('/api/pair/poll', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, deviceId }) }, env)).json()) as { token: string };

  it('adds a TV, changes its pages, sends a command, replaces the box and removes it', async () => {
    const owner = await signIn('owner');
    const admin = await signIn('admin');
    const ids = await seed();

    const a = await startPairing(env.DB, 'device-tv-a-001');
    const added = (await (await req('/api/admin/screens', { body: { code: a.code.toLowerCase(), name: 'TV 1', pageIds: [ids[0]], pageSeconds: 30 }, cookie: admin })).json()) as { screenId: number };
    const tokenA = (await pairPoll(a.code, 'device-tv-a-001')).token;
    expect((await tvPoll(tokenA)).status).toBe(200);

    expect(added).toMatchObject({ ok: true });
    const id = added.screenId;
    expect(await (await req(`/api/admin/screens/${id}`, { method: 'PUT', body: { name: 'TV 1', pageIds: [ids[2], ids[1]], pageSeconds: 20 }, cookie: admin })).json()).toEqual({ ok: true });
    expect((await req(`/api/admin/screens/${id}`, { method: 'PUT', body: { name: 'TV 1', pageIds: [999], pageSeconds: 20 }, cookie: admin })).status).toBe(400);
    await req(`/api/admin/screens/${id}/command`, { body: { command: 'reload' }, cookie: admin });
    const polled = (await (await tvPoll(tokenA)).json()) as { bundle: string; command: string };
    expect(polled.command).toBe('reload');
    await tvPoll(tokenA, polled.bundle);

    type S = { id: number; pageIds: number[]; pageSeconds: number; current: boolean; device: string };
    const list = (await (await req('/api/admin/screens', { cookie: admin })).json()) as { screens: S[] };
    expect(list.screens.find((s) => s.id === id)).toMatchObject({ pageIds: [ids[2], ids[1]], pageSeconds: 20, current: true, device: '-001' });

    const b = await startPairing(env.DB, 'device-tv-b-002');
    expect(await (await req(`/api/admin/screens/${id}/replace`, { body: { code: b.code }, cookie: admin })).json()).toEqual({ ok: true });
    expect((await tvPoll(tokenA)).status).toBe(401);
    const tokenB = (await pairPoll(b.code, 'device-tv-b-002')).token;
    expect((await tvPoll(tokenB)).status).toBe(200);

    expect((await req(`/api/admin/screens/${id}`, { method: 'DELETE', cookie: admin })).status).toBe(403);
    expect((await req(`/api/admin/screens/${id}`, { method: 'DELETE', cookie: owner })).status).toBe(200);
    expect((await tvPoll(tokenB)).status).toBe(401);
  });

  it('keeps a time for each page of a TV and puts it into the bundle', async () => {
    const cookie = await signIn();
    const ids = await seed();
    await req('/api/admin/publish', { cookie, body: {} });
    const a = await startPairing(env.DB, 'device-times-001');
    const body = { code: a.code, name: 'TV T', pageIds: [ids[0], ids[1], ids[2]], pageSeconds: 30, pageTimes: [60, null, 300] };
    const { screenId } = (await (await req('/api/admin/screens', { body, cookie })).json()) as { screenId: number };
    type S = { id: number; pageIds: number[]; pageTimes: number[] };
    const one = async () => ((await (await req('/api/admin/screens', { cookie })).json()) as { screens: S[] }).screens.find((s) => s.id === screenId)!;
    // null: the TV's default.
    expect((await one()).pageTimes).toEqual([60, 30, 300]);

    const token = (await pairPoll(a.code, 'device-times-001')).token;
    const { bundle } = (await (await tvPoll(token)).json()) as { bundle: string };
    const b = (await (await app.request(`/bundle/${bundle}.json`, {}, env)).json()) as { screen: { pageSeconds: number }; pages: { id: number; seconds: number | null }[] };
    expect(b.screen.pageSeconds).toBe(30);
    expect(b.pages.map((p) => [p.id, p.seconds])).toEqual([
      [ids[0], 60],
      [ids[1], null],
      [ids[2], 300],
    ]);

    // Changed in the dialog: new order and times.
    const put = (pageIds: (number | undefined)[], pageTimes?: (number | null)[]) => req(`/api/admin/screens/${screenId}`, { method: 'PUT', body: { name: 'TV T', pageIds, pageSeconds: 30, pageTimes }, cookie });
    expect((await put([ids[2], ids[0]], [15, 45])).status).toBe(200);
    expect(await one()).toMatchObject({ pageIds: [ids[2], ids[0]], pageTimes: [15, 45] });
    // Without times (an older admin page): every page takes the default.
    expect((await put([ids[1]])).status).toBe(200);
    expect((await one()).pageTimes).toEqual([30]);
    // A time for each page, from 10 s to 10 min.
    expect((await put([ids[0], ids[1]], [60])).status).toBe(400);
    expect((await put([ids[0]], [5])).status).toBe(400);
    expect((await put([ids[0]], [601])).status).toBe(400);
  });

  it('saves the category switches for all TVs', async () => {
    const cookie = await signIn();
    const r = await req('/api/admin/settings', { method: 'PUT', body: { shownCategories: [1, 9], hiddenItems: [5] }, cookie });
    expect(await r.json()).toEqual({ shownCategories: [1, 9], hiddenItems: [5] });
    expect(await (await req('/api/admin/settings', { cookie })).json()).toEqual({ shownCategories: [1, 9], hiddenItems: [5] });
  });
});
