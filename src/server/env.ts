export interface Env {
  DB: D1Database;
  /** The mobile API, for example https://app.barvysta.com.ua. */
  MENU_API_BASE: string;
  /** "dev" turns on the dev routes (seed, pair without admin). Anything else behaves as production. */
  ENVIRONMENT?: string;
}

export type AppEnv = { Bindings: Env };
