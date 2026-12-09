/** Calls to the admin API and the data the admin pages share. */
import { useCallback, useEffect, useState } from 'react';
import type { MediaList, Menu } from '../board/menu';
import type { BoardSettings, Page } from '../board/types';

export type Role = 'owner' | 'admin';
export interface Me {
  telegramId: number;
  role: Role;
}

export interface AdminPage {
  id: number;
  name: string;
  draft: Page;
  live: Page | null;
  version: number;
  published: boolean;
  dirty: boolean;
  updatedAt: number;
}

export interface AdminScreen {
  id: number;
  name: string;
  pageIds: number[];
  pageSeconds: number;
  /** Seconds for each page, in the order of pageIds. */
  pageTimes: number[];
  device: string | null;
  pairedAt: number | null;
  lastSeen: number | null;
  appVersion: string | null;
  resolution: string | null;
  offline: { ready: boolean; bytes: number; missing: number } | null;
  current: boolean;
  shownSince: number | null;
  command: string | null;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    public body: Record<string, unknown>,
  ) {
    super(code);
  }
}

/** JSON request. A 401 from the admin API means the session ended: the page goes back to sign-in. */
export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
    headers: init.body !== undefined ? { 'content-type': 'application/json' } : {},
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    credentials: 'same-origin',
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    if (res.status === 401 && path.startsWith('/api/admin/')) window.dispatchEvent(new Event('bv-signed-out'));
    throw new ApiError(res.status, String(body.error ?? res.status), body);
  }
  return body as T;
}

/** Loads a value and loads it again on `reload()` and every `everyMs` (if given). */
export function useLoad<T>(path: string, everyMs?: number): { data: T | null; error: string | null; reload: () => Promise<void> } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      setData(await api<T>(path));
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.code : String(e));
    }
  }, [path]);
  useEffect(() => {
    reload();
    if (!everyMs) return;
    const t = setInterval(reload, everyMs);
    return () => clearInterval(t);
  }, [reload, everyMs]);
  return { data, error, reload };
}

/** Everything the editor and the TV previews need. */
export interface AdminData {
  menu: Menu | null;
  media: MediaList | null;
  settings: BoardSettings | null;
  pages: AdminPage[] | null;
  screens: { now: number; screens: AdminScreen[] } | null;
  menuError: string | null;
  reloadPages: () => Promise<void>;
  reloadScreens: () => Promise<void>;
  setSettings: (s: BoardSettings) => Promise<void>;
}

export function useAdminData(): AdminData {
  const menu = useLoad<Menu>('/api/menu', 5 * 60_000);
  const media = useLoad<MediaList>('/api/media', 5 * 60_000);
  const settings = useLoad<BoardSettings>('/api/admin/settings');
  const pages = useLoad<AdminPage[]>('/api/admin/pages');
  const screens = useLoad<{ now: number; screens: AdminScreen[] }>('/api/admin/screens', 15_000);
  const [local, setLocal] = useState<BoardSettings | null>(null);
  return {
    menu: menu.data,
    media: media.data,
    settings: local ?? settings.data,
    pages: pages.data,
    screens: screens.data,
    menuError: menu.error,
    reloadPages: pages.reload,
    reloadScreens: screens.reload,
    setSettings: async (s) => {
      setLocal(s);
      setLocal(await api<BoardSettings>('/api/admin/settings', { method: 'PUT', body: s }));
    },
  };
}

// ---- text ------------------------------------------------------------------------------------------------------

export const plural = (n: number, one: string, few: string, many: string) => {
  const d = n % 10;
  const h = n % 100;
  return `${n} ${d === 1 && h !== 11 ? one : d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many}`;
};

export const hhmm = (t: number) => new Date(t).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Kyiv' });

export const megabytes = (bytes: number) => (bytes < 1e6 ? '< 1 МБ' : `${Math.round(bytes / 1e6)} МБ`);

export function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} с тому`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} хв тому`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} год тому` : `${Math.round(h / 24)} дн тому`;
}
