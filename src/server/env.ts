export interface Env {
  DB: D1Database;
  /** The mobile API, for example https://app.barvysta.com.ua. */
  MENU_API_BASE: string;
  /**
   * Shared secret with the mobile API (header `x-tv-admin-secret`) for the admin sign-in routes `/v1/tv-admin/*`
   * and the TV menu `/v1/tv/menu`. Set it with `wrangler pages secret put TV_ADMIN_SECRET`. Without it the admin
   * sign-in is off and the TV uses the public menu.
   */
  TV_ADMIN_SECRET?: string;
  /** "dev" turns on the dev routes (seed, pair and sign-in without Telegram). Anything else behaves as production. */
  ENVIRONMENT?: string;
}

export type Role = 'owner' | 'admin';

/** A signed-in admin (owners and administrators of @barvysta_bot). */
export interface Admin {
  telegramId: number;
  role: Role;
}

export type AppEnv = { Bindings: Env; Variables: { admin: Admin } };
