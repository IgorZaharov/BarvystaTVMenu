import { env } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Bundle } from '../../src/board/bundle';
import { app } from '../../src/server/app';
import { pollPairing, startPairing } from '../../src/server/screens';
import menu from '../fixtures/menu.json';

const media = {
  version: 'm1',
  videos: [{ url: 'https://menu.test/media/video/1CODEqCL3Chxj_RRIcAzxYMVIGlGLj5FN/a.mp4', poster: null, width: 720, height: 1280, duration: 11.77, bytes: 1906077 }],
};

let menuUp = true;
beforeEach(() => {
  menuUp = true;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!menuUp) return new Response('down', { status: 503 });
    if (url === 'https://menu.test/v1/menu?lang=uk') return Response.json(menu);
    if (url === 'https://menu.test/v1/media/signin') return Response.json(media);
    throw new Error('unexpected fetch ' + url);
  });
});
afterEach(() => vi.restoreAllMocks());

const call = (path: string, body?: unknown, headers: Record<string, string> = {}, bindings = env) =>
  app.request(path, body === undefined ? { headers } : { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }, bindings);

const DEVICE = 'device-0123456789';

async function seedAndPair(name = 'TV 1') {
  const seed = await call('/api/dev/seed', {});
  const pageIds = seed.status === 200 ? ((await seed.json()) as { pageIds: number[] }).pageIds : [1, 2, 3];
  const { code } = (await (await call('/api/pair/start', { deviceId: DEVICE })).json()) as { code: string };
  const paired = await call('/api/dev/pair', { code, name, pageIds: [pageIds[1]!, pageIds[2]!], pageSeconds: 20 });
  expect(paired.status).toBe(200);
  const poll = (await (await call('/api/pair/poll', { code, deviceId: DEVICE })).json()) as { status: string; token: string };
  expect(poll.status).toBe('paired');
  return { token: poll.token, code };
}

describe('pairing', () => {
  it('gives a readable 6-character code and the same code again while it is valid', async () => {
    const a = await startPairing(env.DB, 'dev-a-0000000');
    expect(a.code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect((await startPairing(env.DB, 'dev-a-0000000')).code).toBe(a.code);
    expect((await startPairing(env.DB, 'dev-b-0000000')).code).not.toBe(a.code);
  });

  it('is pending until an admin enters the code, then hands the token out once', async () => {
    const { code } = (await (await call('/api/pair/start', { deviceId: 'dev-c-0000000' })).json()) as { code: string };
    expect(await pollPairing(env.DB, code, 'dev-c-0000000')).toEqual({ status: 'pending' });
    expect(await pollPairing(env.DB, code, 'other-device-00')).toEqual({ status: 'expired' });
    const { token } = await seedAndPair();
    expect(token.length).toBeGreaterThan(30);
  });

  it('rejects an unknown or expired code and an unknown page', async () => {
    await call('/api/dev/seed', {});
    expect(await (await call('/api/dev/pair', { code: 'ZZZZZZ', name: 'x', pageIds: [1] })).json()).toEqual({ ok: false, error: 'CODE_UNKNOWN' });
    const { code } = await startPairing(env.DB, 'dev-d-0000000', Date.now() - 16 * 60 * 1000);
    expect(await (await call('/api/dev/pair', { code, name: 'x', pageIds: [1] })).json()).toEqual({ ok: false, error: 'CODE_EXPIRED' });
    const fresh = await startPairing(env.DB, 'dev-e-0000000');
    expect(await (await call('/api/dev/pair', { code: fresh.code, name: 'x', pageIds: [999] })).json()).toEqual({ ok: false, error: 'PAGE_UNKNOWN' });
  });

  it('stores only a hash of the device token', async () => {
    const { token } = await seedAndPair();
    const row = await env.DB.prepare('SELECT device_token_hash FROM screens').first<{ device_token_hash: string }>();
    expect(row!.device_token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row!.device_token_hash).not.toContain(token);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM pairings WHERE token IS NOT NULL').first('n')).toBe(0);
  });
});

describe('poll and bundle', () => {
  it('answers 401 without a valid token', async () => {
    expect((await call('/api/screen/poll', {})).status).toBe(401);
    expect((await call('/api/screen/poll', {}, { authorization: 'Bearer nope' })).status).toBe(401);
  });

  it('returns the bundle hash; the bundle holds the TV pages in order, the menu and the videos', async () => {
    const { token } = await seedAndPair('TV 2');
    const res = await call('/api/screen/poll', { version: null, appVersion: '1.0.0', resolution: '1920x1080', offline: { ready: true, bytes: 100, missing: 0 } }, { authorization: 'Bearer ' + token });
    expect(res.status).toBe(200);
    const { bundle, command } = (await res.json()) as { bundle: string; command: string | null };
    expect(bundle).toMatch(/^[0-9a-f]{32}$/);
    expect(command).toBeNull();

    const file = await call(`/bundle/${bundle}.json`);
    expect(file.headers.get('cache-control')).toContain('immutable');
    const b = Bundle.parse(await file.json());
    expect(b.screen).toMatchObject({ name: 'TV 2', pageSeconds: 20 });
    expect(b.pages.map((p) => p.page.name)).toEqual(['Сезонне, чай, їжа', 'Зима, відео']);
    expect(b.menu.items).toHaveLength(177);
    expect(b.media?.videos).toHaveLength(1);

    const row = await env.DB.prepare("SELECT app_version, resolution, last_seen, bundle_hash FROM screens WHERE name = 'TV 2'").first<Record<string, unknown>>();
    expect(row).toMatchObject({ app_version: '1.0.0', resolution: '1920x1080', bundle_hash: bundle });
  });

  it('keeps the same hash while nothing changes, and the last bundle when the menu API is down', async () => {
    const { token } = await seedAndPair();
    const poll = async () => ((await (await call('/api/screen/poll', {}, { authorization: 'Bearer ' + token })).json()) as { bundle: string }).bundle;
    const first = await poll();
    expect(await poll()).toBe(first);
    menuUp = false;
    // The edge cache may still hold the menu; with or without it the TV gets a bundle it already has.
    expect(await poll()).toBe(first);
  });

  it('delivers a command once', async () => {
    const { token } = await seedAndPair();
    await env.DB.prepare("UPDATE screens SET command = 'reload'").run();
    const poll = async () => ((await (await call('/api/screen/poll', {}, { authorization: 'Bearer ' + token })).json()) as { command: string | null }).command;
    expect(await poll()).toBe('reload');
    expect(await poll()).toBeNull();
  });

  it('a removed TV gets 401, so it shows a new pairing code', async () => {
    const { token } = await seedAndPair();
    await env.DB.prepare('DELETE FROM screens').run();
    expect((await call('/api/screen/poll', {}, { authorization: 'Bearer ' + token })).status).toBe(401);
  });

  it('serves no bundle for an unknown or malformed name', async () => {
    expect((await call('/bundle/' + '0'.repeat(32) + '.json')).status).toBe(404);
    expect((await call('/bundle/../x.json')).status).toBe(404);
  });
});

describe('dev routes', () => {
  it('are off outside ENVIRONMENT=dev', async () => {
    expect((await call('/api/dev/seed', {}, {}, { ...env, ENVIRONMENT: 'production' })).status).toBe(404);
  });
});
