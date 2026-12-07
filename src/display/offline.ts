/**
 * The offline store: the bundle file and every photo and video the TV pages use (plan: "Offline mode").
 *
 * - In the Barvysta TV app: the app's own storage, through the bridge. A stored URL is always answered from disk,
 *   so the page simply uses the normal URLs.
 * - In a plain browser: Cache Storage, and the service worker (public/sw.js) answers stored URLs when the network
 *   fails. Video from another site is stored as an opaque copy there, which the browser cannot seek in; full
 *   offline video is an app feature.
 */
import { bridge } from './device';

export interface OfflineStore {
  /** Downloads url into the store. Resolves true when it is stored. */
  put(url: string): Promise<boolean>;
  has(url: string): Promise<boolean>;
  remove(url: string): Promise<void>;
  /** Stored URLs. */
  list(): Promise<string[]>;
  bytes(): Promise<number>;
}

const CACHE = 'barvysta-offline-v1';

// ---- app ----------------------------------------------------------------------------------------------------------

type Waiter = (ok: boolean) => void;
const waiters = new Map<string, Waiter[]>();
const CALLBACK = '__bvCacheDone';

function appStore(): OfflineStore {
  const b = bridge()!;
  (window as unknown as Record<string, unknown>)[CALLBACK] = (url: string, ok: boolean) => {
    const w = waiters.get(url) ?? [];
    waiters.delete(url);
    w.forEach((f) => f(ok));
  };
  return {
    put: (url) =>
      new Promise((resolve) => {
        if (b.cacheHas(url)) return resolve(true);
        const list = waiters.get(url);
        if (list) return list.push(resolve);
        waiters.set(url, [resolve]);
        if (!b.cachePut(url, CALLBACK)) {
          waiters.delete(url);
          resolve(false);
        }
      }),
    has: async (url) => b.cacheHas(url),
    remove: async (url) => {
      b.cacheRemove(url);
    },
    list: async () => (JSON.parse(b.cacheList()) as { url: string }[]).map((x) => x.url),
    bytes: async () => b.cacheBytes(),
  };
}

// ---- browser ------------------------------------------------------------------------------------------------------

function browserStore(): OfflineStore {
  const open = () => caches.open(CACHE);
  return {
    put: async (url) => {
      try {
        const c = await open();
        if (await c.match(url)) return true;
        const sameOrigin = new URL(url, location.href).origin === location.origin;
        const res = await fetch(url, sameOrigin ? {} : { mode: 'no-cors' });
        if (res.type !== 'opaque' && !res.ok) return false;
        await c.put(url, res);
        return true;
      } catch {
        return false;
      }
    },
    has: async (url) => !!(await (await open()).match(url)),
    remove: async (url) => {
      await (await open()).delete(url);
    },
    list: async () => (await (await open()).keys()).map((r) => r.url),
    bytes: async () => (await navigator.storage?.estimate?.())?.usage ?? 0,
  };
}

let store: OfflineStore | null = null;

export function offlineStore(): OfflineStore {
  if (!store) {
    store = bridge() ? appStore() : 'caches' in window ? browserStore() : memoryStore();
    if (!bridge() && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  }
  return store;
}

/** No storage at all (very old browser): the page still works online. */
function memoryStore(): OfflineStore {
  const set = new Set<string>();
  return {
    put: async (url) => (set.add(url), true),
    has: async (url) => set.has(url),
    remove: async (url) => void set.delete(url),
    list: async () => [...set],
    bytes: async () => 0,
  };
}

/** Reads a stored JSON file. In the app the WebView answers from disk; in a browser Cache Storage does. */
export async function readStoredJson(url: string): Promise<unknown> {
  if (!bridge() && 'caches' in window) {
    const hit = await (await caches.open(CACHE)).match(url);
    if (hit) return hit.json();
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

/** Downloads urls, at most `parallel` at a time. Resolves with the URLs that failed. */
export async function putAll(s: OfflineStore, urls: string[], parallel = 3): Promise<string[]> {
  const failed: string[] = [];
  const queue = [...urls];
  const worker = async () => {
    for (let u = queue.shift(); u !== undefined; u = queue.shift()) if (!(await s.put(u))) failed.push(u);
  };
  await Promise.all(Array.from({ length: Math.min(parallel, urls.length) }, worker));
  return failed;
}
