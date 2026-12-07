/**
 * The TV loop: poll the API every 15 s, download a new bundle and all its files, then switch to it.
 * Without network the TV keeps showing the last bundle from the offline store.
 */
import { Bundle } from '../board/bundle';
import { assetsOf, resolvePage, type ResolvedPage } from '../board/resolve';
import { appVersion, deviceId, getToken, resolution, restartApp, setToken } from './device';
import { offlineStore, putAll, readStoredJson } from './offline';

export const POLL_MS = 15_000;
/** After this long the TV switches to a new version even if some files did not download (plan: offline mode). */
export const SWITCH_ANYWAY_MS = 10 * 60_000;
const KEEP_UNUSED_MS = 7 * 24 * 60 * 60_000;
const KEY_BUNDLE = 'bv.bundle';
const KEY_USED = 'bv.used';

export const bundleUrl = (hash: string) => new URL(`/bundle/${hash}.json`, location.href).href;

export interface Shown {
  hash: string;
  bundle: Bundle;
  pages: ResolvedPage[];
}

export function resolveBundle(bundle: Bundle): ResolvedPage[] {
  return bundle.pages.map((p) => resolvePage({ page: p.page, menu: bundle.menu, settings: bundle.settings, media: bundle.media }));
}

/** The last bundle this TV showed, from the offline store. */
export async function loadLast(): Promise<Shown | null> {
  const s = offlineStore();
  let hash = localStorage.getItem(KEY_BUNDLE);
  if (!hash) {
    // localStorage was cleared: take a stored bundle file.
    const stored = (await s.list()).map((u) => /\/bundle\/([0-9a-f]{32})\.json$/.exec(u)?.[1]).filter((h): h is string => !!h);
    hash = stored.at(-1) ?? null;
  }
  if (!hash || !(await s.has(bundleUrl(hash)))) return null;
  try {
    const bundle = Bundle.parse(await readStoredJson(bundleUrl(hash)));
    return { hash, bundle, pages: resolveBundle(bundle) };
  } catch {
    return null;
  }
}

export type PollResult = { kind: 'unpaired' } | { kind: 'offline' } | { kind: 'ok'; hash: string | null; command: string | null };

export async function poll(status: { version: string | null; offline: { ready: boolean; bytes: number; missing: number } | null }): Promise<PollResult> {
  try {
    const res = await fetch('/api/screen/poll', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + getToken() },
      body: JSON.stringify({ ...status, appVersion: appVersion(), resolution: resolution() }),
    });
    if (res.status === 401) {
      setToken('');
      return { kind: 'unpaired' };
    }
    if (!res.ok) return { kind: 'offline' };
    const body = (await res.json()) as { bundle: string | null; command: string | null };
    return { kind: 'ok', hash: body.bundle, command: body.command };
  } catch {
    return { kind: 'offline' };
  }
}

export function runCommand(command: string | null): void {
  if (command === 'reload') location.reload();
  if (command === 'restart') restartApp();
}

/**
 * Downloads the bundle and its files. Resolves with the new state when everything is stored,
 * or when `since` is older than SWITCH_ANYWAY_MS (then missing files are left out). Null: not ready yet.
 */
export async function prepare(hash: string, since: number): Promise<{ shown: Shown; missing: number } | null> {
  const s = offlineStore();
  if (!(await s.put(bundleUrl(hash)))) return null;
  const bundle = Bundle.parse(await readStoredJson(bundleUrl(hash)));
  const pages = resolveBundle(bundle);
  const failed = await putAll(s, assetsOf(pages));
  if (failed.length && Date.now() - since < SWITCH_ANYWAY_MS) return null;
  return { shown: { hash, bundle, pages }, missing: failed.length };
}

/** Remembers the shown bundle and deletes stored files that no bundle used for 7 days. */
export async function commit(shown: Shown): Promise<void> {
  localStorage.setItem(KEY_BUNDLE, shown.hash);
  const s = offlineStore();
  const now = Date.now();
  const used = JSON.parse(localStorage.getItem(KEY_USED) ?? '{}') as Record<string, number>;
  for (const u of [bundleUrl(shown.hash), ...assetsOf(shown.pages)]) used[u] = now;
  for (const u of await s.list()) {
    used[u] ??= now;
    if (now - used[u] > KEEP_UNUSED_MS) {
      await s.remove(u);
      delete used[u];
    }
  }
  localStorage.setItem(KEY_USED, JSON.stringify(used));
}

export async function offlineStatus(shown: Shown | null): Promise<{ ready: boolean; bytes: number; missing: number } | null> {
  if (!shown) return null;
  const s = offlineStore();
  const urls = [bundleUrl(shown.hash), ...assetsOf(shown.pages)];
  let missing = 0;
  for (const u of urls) if (!(await s.has(u))) missing++;
  return { ready: missing === 0, bytes: await s.bytes(), missing };
}

// ---- pairing ---------------------------------------------------------------------------------------------------

export async function pairStart(): Promise<{ code: string; expiresAt: number } | null> {
  try {
    const res = await fetch('/api/pair/start', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ deviceId: deviceId() }) });
    return res.ok ? ((await res.json()) as { code: string; expiresAt: number }) : null;
  } catch {
    return null;
  }
}

export async function pairPoll(code: string): Promise<'pending' | 'expired' | 'paired' | 'offline'> {
  try {
    const res = await fetch('/api/pair/poll', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, deviceId: deviceId() }) });
    if (!res.ok) return 'offline';
    const r = (await res.json()) as { status: 'pending' | 'expired' } | { status: 'paired'; token: string };
    if (r.status === 'paired') {
      setToken(r.token);
      return 'paired';
    }
    return r.status;
  } catch {
    return 'offline';
  }
}
