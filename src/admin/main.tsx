/**
 * Admin site at /admin: sign-in through @barvysta_bot, the TVs page and the page editor.
 * Mockups: design/mockup/project Login, Screens and Admin.
 */
import '@fontsource/cormorant-garamond/700.css';
import '@fontsource/montserrat/400.css';
import '@fontsource/montserrat/600.css';
import '@fontsource/montserrat/700.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './admin.css';
import { api, ApiError, useAdminData, type Me } from './api';
import { Editor } from './Editor';
import { Screens } from './Screens';

type Tab = 'tvs' | 'pages';
const tabOf = (): Tab => (location.hash.startsWith('#/pages') ? 'pages' : 'tvs');

function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [auth, setAuth] = useState<{ telegram: boolean; dev: boolean }>({ telegram: true, dev: false });
  const check = useCallback(async () => {
    try {
      setMe(await api<Me>('/api/auth/me'));
    } catch (e) {
      if (e instanceof ApiError) setAuth({ telegram: !!e.body.telegram, dev: !!e.body.dev });
      setMe(null);
    }
  }, []);
  useEffect(() => {
    check();
    const out = () => setMe(null);
    window.addEventListener('bv-signed-out', out);
    return () => window.removeEventListener('bv-signed-out', out);
  }, [check]);
  if (me === undefined) return null;
  return me ? <Shell me={me} onSignOut={() => setMe(null)} /> : <Login auth={auth} onDone={check} />;
}

// ---- sign-in ---------------------------------------------------------------------------------------------------

const REJECTED: Record<string, string> = {
  NOT_ADMIN: 'Немає доступу. Цей акаунт Telegram не є власником чи адміністратором бота.',
  DENIED: 'Вхід скасовано в Telegram («Це не я»).',
  EXPIRED: 'Посилання застаріло. Почніть вхід ще раз.',
};

function Login({ auth, onDone }: { auth: { telegram: boolean; dev: boolean }; onDone: () => void }) {
  const [state, setState] = useState<{ step: 'idle' } | { step: 'waiting'; url: string } | { step: 'error'; text: string }>({ step: 'idle' });
  const [tick, setTick] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval>>(undefined);
  useEffect(() => () => clearInterval(timer.current), []);

  const start = async () => {
    // Open the tab now, in the click: a tab opened after an await is blocked as a pop-up.
    const tab = window.open('', '_blank');
    try {
      const r = await api<{ url: string }>('/api/auth/start', { body: {} });
      if (tab) tab.location.href = r.url;
      setState({ step: 'waiting', url: r.url });
      clearInterval(timer.current);
      timer.current = setInterval(async () => {
        setTick((t) => t + 1);
        const p = await api<{ status: string; reason?: string }>('/api/auth/poll', { body: {} }).catch(() => ({ status: 'pending' }) as { status: string; reason?: string });
        if (p.status === 'pending') return;
        clearInterval(timer.current);
        if (p.status === 'confirmed') onDone();
        else setState({ step: 'error', text: REJECTED[p.reason ?? ''] ?? REJECTED.EXPIRED! });
      }, 2000);
    } catch {
      tab?.close();
      setState({ step: 'error', text: 'Бот зараз недоступний. Спробуйте за хвилину.' });
    }
  };
  const cancel = () => {
    clearInterval(timer.current);
    setState({ step: 'idle' });
  };
  const devLogin = async () => {
    await api('/api/dev/login', { body: {} });
    onDone();
  };

  return (
    <div className="login">
      <section className="login-main">
        <img src="/logo.png" alt="Barvysta" className="login-logo" />
        <h1>Адмінка TV меню</h1>
        <p className="muted">Вхід для власників і адміністраторів бота @barvysta_bot. Пароль не потрібен: вхід підтверджується в Telegram.</p>
        {state.step === 'waiting' ? (
          <div className="card login-wait">
            <div className="row gap12 bold">
              <span className="dot" style={{ opacity: tick % 2 ? 0.25 : 1 }} />
              Чекаємо підтвердження в Telegram
            </div>
            <div className="muted">Telegram відкрився в новій вкладці. Якщо ні, відкрийте бота за посиланням і натисніть «Start».</div>
            <a href={state.url} target="_blank" rel="noreferrer" className="link">
              {state.url.replace('https://', '')}
            </a>
            <div className="muted small">Посилання діє 10 хвилин.</div>
            <button type="button" className="btn" onClick={cancel}>
              Скасувати
            </button>
          </div>
        ) : (
          <>
            {auth.telegram ? (
              <button type="button" className="btn-primary btn-lg" onClick={start}>
                <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="#fff" strokeWidth="2" strokeLinejoin="round">
                  <path d="M21 4L3 11l6 2 2 6 3-4 5 4z" />
                  <path d="M9 13l12-9" />
                </svg>
                Увійти через Telegram
              </button>
            ) : (
              <div className="note-warn">Вхід через Telegram ще не налаштовано на сервері (секрет TV_ADMIN_SECRET).</div>
            )}
            {auth.dev ? (
              <button type="button" className="btn" onClick={devLogin}>
                Увійти як власник (лише для розробки)
              </button>
            ) : null}
            {state.step === 'error' ? (
              <div className="note-error" role="alert">
                {state.text}
              </div>
            ) : null}
          </>
        )}
        <div className="login-help">
          <strong>Немає доступу?</strong> Попросіть власника написати боту <code>/addadmin 0981234567</code> з вашим номером. Потім відкрийте бота й натисніть «Поділитися номером».
        </div>
      </section>
      <section className="login-side" aria-hidden="true">
        <div className="login-bubble">
          Вхід в адмінку TV меню, розпочатий о {new Date().toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' })}.
          <br />
          <br />
          Якщо це ви, натисніть «Підтвердити».
          <div className="login-bubble-btns">
            <span>Підтвердити</span>
            <span>Це не я</span>
          </div>
        </div>
      </section>
    </div>
  );
}

// ---- shell -----------------------------------------------------------------------------------------------------

function Shell({ me, onSignOut }: { me: Me; onSignOut: () => void }) {
  const [tab, setTab] = useState<Tab>(tabOf);
  const data = useAdminData();
  useEffect(() => {
    const on = () => setTab(tabOf());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const signOut = async () => {
    await api('/api/auth/logout', { body: {} }).catch(() => undefined);
    onSignOut();
  };
  const dirty = data.pages?.filter((p) => p.dirty).length ?? 0;
  const [publishing, setPublishing] = useState(false);
  const publish = async () => {
    setPublishing(true);
    try {
      await api('/api/admin/publish', { body: {} });
      await data.reloadPages();
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className="shell">
      <header className="top">
        <img src="/logo.png" alt="Barvysta" className="top-logo" />
        <div className="top-title">TV меню</div>
        <nav className="top-nav">
          <a href="#/tvs" aria-current={tab === 'tvs' ? 'page' : undefined}>
            Телевізори
          </a>
          <a href="#/pages" aria-current={tab === 'pages' ? 'page' : undefined}>
            Сторінки меню
          </a>
        </nav>
        {tab === 'pages' ? (
          <>
            <div className="top-status">
              <span className="dot" style={{ background: data.menu ? '#A9DDB4' : '#E8A0A0' }} />
              {data.menu ? `Poster: ${data.menu.items.length} товарів` : data.menuError ? 'Меню недоступне' : 'Завантажуємо меню…'}
            </div>
            <button type="button" className="btn-primary" onClick={publish} disabled={!dirty || publishing}>
              {publishing ? 'Публікуємо…' : dirty ? `Опублікувати (${dirty})` : 'Усе опубліковано'}
            </button>
          </>
        ) : (
          <div className="top-status">
            <span>Увійшли через Telegram</span>
            <span className="chip-gold">{me.role === 'owner' ? 'Власник' : 'Адміністратор'}</span>
          </div>
        )}
        <button type="button" className="btn-dark" onClick={signOut}>
          Вийти
        </button>
      </header>
      {tab === 'tvs' ? <Screens me={me} data={data} /> : <Editor me={me} data={data} />}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
