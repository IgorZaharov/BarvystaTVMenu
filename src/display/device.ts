/**
 * The TV device: its id, its token and the app bridge (android/README.md, "JS bridge").
 * In the Barvysta TV app the bridge keeps the id and the token, so clearing WebView data does not unpair the TV.
 * In a plain browser (tests, a TV without the app) localStorage keeps them.
 */
export interface BarvystaTVBridge {
  deviceId(): string;
  appVersion(): string;
  appVersionCode(): number;
  getToken(): string;
  setToken(token: string): void;
  restartApp(): void;
  screenInfo(): string;
  cachePut(url: string, callbackName?: string): boolean;
  cacheHas(url: string): boolean;
  cacheState(url: string): string;
  cacheList(): string;
  cacheRemove(url: string): boolean;
  cacheBytes(): number;
}

declare global {
  interface Window {
    BarvystaTV?: BarvystaTVBridge;
  }
}

export const bridge = (): BarvystaTVBridge | undefined => window.BarvystaTV;

const KEY_ID = 'bv.deviceId';
const KEY_TOKEN = 'bv.token';

export function deviceId(): string {
  const b = bridge();
  if (b) return b.deviceId();
  let id = localStorage.getItem(KEY_ID);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(KEY_ID, id);
  }
  return id;
}

export function getToken(): string {
  return bridge()?.getToken() ?? localStorage.getItem(KEY_TOKEN) ?? '';
}

export function setToken(token: string): void {
  const b = bridge();
  if (b) b.setToken(token);
  else if (token) localStorage.setItem(KEY_TOKEN, token);
  else localStorage.removeItem(KEY_TOKEN);
}

export function appVersion(): string | null {
  return bridge()?.appVersion() ?? null;
}

/** "1920x1080": the real screen pixels when the app knows them. */
export function resolution(): string {
  const b = bridge();
  if (b) {
    try {
      const s = JSON.parse(b.screenInfo()) as { widthPx: number; heightPx: number };
      return `${s.widthPx}x${s.heightPx}`;
    } catch {
      // fall through to the browser numbers
    }
  }
  return `${Math.round(screen.width * devicePixelRatio)}x${Math.round(screen.height * devicePixelRatio)}`;
}

export function restartApp(): void {
  const b = bridge();
  if (b) b.restartApp();
  else location.reload();
}
