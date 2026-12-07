/** Small server helpers: random codes and tokens, hashing, upstream fetch with the edge cache. */

/** Pairing code letters: no 0/O and no 1/I, so the code is easy to read on a TV across the room. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function randomCode(length = 6): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  let out = '';
  for (const b of bytes) out += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return out;
}

/** 32 random bytes, base64url. */
export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** How long a menu or media copy is kept at the edge. The mobile API itself reads Poster at most every 10 minutes. */
const UPSTREAM_TTL_S = 60;

/**
 * GET <base><path>, validated, kept in the edge cache for UPSTREAM_TTL_S.
 * Server to server: the mobile API allows browser (CORS) calls only in development.
 */
export async function upstream<T>(base: string, path: string, schema: { parse: (v: unknown) => T }, headers: Record<string, string> = {}): Promise<T> {
  const url = base.replace(/\/+$/, '') + path;
  const cache = typeof caches !== 'undefined' ? (caches as unknown as { default?: Cache }).default : undefined;
  const key = new Request(url);
  const hit = await cache?.match(key);
  if (hit) return schema.parse(await hit.json());
  const res = await fetch(url, { headers: { accept: 'application/json', ...headers } });
  if (!res.ok) throw new Error(`upstream ${path}: HTTP ${res.status}`);
  const body = schema.parse(await res.json());
  await cache?.put(key, new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json', 'cache-control': `max-age=${UPSTREAM_TTL_S}` } }));
  return body;
}
