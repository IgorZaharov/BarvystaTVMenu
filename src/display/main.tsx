/**
 * The TV display at /s. No token: the pairing screen with a code. With a token: the TV pages, in turn.
 * Plan: "Display page", "Offline mode", "Screens: add and remove TVs".
 */
import '@fontsource/cormorant-garamond/600.css';
import '@fontsource/cormorant-garamond/700.css';
import '@fontsource/montserrat/400.css';
import '@fontsource/montserrat/500.css';
import '@fontsource/montserrat/600.css';
import '@fontsource/montserrat/700.css';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { changedPrices } from '../board/resolve';
import { Board } from '../board/view/Board';
import { appVersion, deviceId, getToken } from './device';
import { commit, loadLast, offlineStatus, pairPoll, pairStart, poll, POLL_MS, prepare, runCommand, type Shown } from './player';
import './display.css';

/** The fixed 1920x1080 stage, scaled to any screen (1080p, 4K, 1366x768, WebView densities). */
function Stage({ children }: { children: ReactNode }) {
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const fit = () => setScale(Math.min(window.innerWidth / 1920, window.innerHeight / 1080));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  return (
    <div className="stage-wrap">
      <div className="stage" style={{ transform: `translate(-50%, -50%) scale(${scale})` }}>
        {children}
      </div>
    </div>
  );
}

function App() {
  const [paired, setPaired] = useState(() => !!getToken());
  return <Stage>{paired ? <Player onUnpaired={() => setPaired(false)} /> : <Pairing onPaired={() => setPaired(true)} />}</Stage>;
}

// ---- pages ---------------------------------------------------------------------------------------------------------

function Player({ onUnpaired }: { onUnpaired: () => void }) {
  const [shown, setShown] = useState<Shown | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [changed, setChanged] = useState<ReadonlySet<string>>(new Set());
  const [index, setIndex] = useState(0);
  const pending = useRef<{ hash: string; since: number } | null>(null);
  const shownRef = useRef<Shown | null>(null);
  shownRef.current = shown;

  // Start from the stored bundle, so a TV without network shows the last menu at once.
  useEffect(() => {
    loadLast().then((last) => {
      if (last) setShown(last);
      setLoaded(true);
    });
  }, []);

  useEffect(() => {
    let stop = false;
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        const cur = shownRef.current;
        const r = await poll({ version: cur?.hash ?? null, offline: await offlineStatus(cur) });
        if (stop) return;
        if (r.kind === 'unpaired') return onUnpaired();
        if (r.kind !== 'ok') return;
        runCommand(r.command);
        if (!r.hash || r.hash === cur?.hash) {
          pending.current = null;
          return;
        }
        if (pending.current?.hash !== r.hash) pending.current = { hash: r.hash, since: Date.now() };
        const next = await prepare(r.hash, pending.current.since);
        if (!next || stop) return;
        pending.current = null;
        await commit(next.shown);
        setChanged(cur ? changedPrices(cur.pages, next.shown.pages) : new Set());
        setIndex(0);
        setShown(next.shown);
      } catch {
        // A broken download or bundle: try again on the next poll; the TV keeps the current pages.
      } finally {
        busy = false;
      }
    };
    tick();
    const t = setInterval(tick, POLL_MS);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [onUnpaired]);

  // Pages in turn, each for its own time (or the TV's default). The timer starts again with each new version.
  const count = shown?.pages.length ?? 0;
  const seconds = (shown?.bundle.pages[index % Math.max(count, 1)]?.seconds ?? shown?.bundle.screen.pageSeconds) || 30;
  useEffect(() => {
    if (count < 2) return;
    const t = setTimeout(() => setIndex((i) => (i + 1) % count), seconds * 1000);
    return () => clearTimeout(t);
  }, [count, seconds, index, shown?.hash]);

  if (!shown) return loaded ? <Message title="Завантажуємо меню" text="Телевізор підключено. Меню зʼявиться, щойно буде мережа." /> : null;
  if (!count) return <Message title={shown.bundle.screen.name} text="Для цього телевізора ще не вибрано сторінки. Виберіть їх в адмінці: «Телевізори», кнопка «Сторінки»." />;
  return (
    <>
      {shown.pages.map((p, i) => (
        <div key={shown.hash + i} className="page" style={{ opacity: i === index % count ? 1 : 0 }}>
          <Board page={p} active={i === index % count} changed={changed} />
        </div>
      ))}
    </>
  );
}

function Message({ title, text }: { title: string; text: string }) {
  return (
    <div className="msg">
      <img src="/logo.png" alt="Barvysta" />
      <h1>{title}</h1>
      <p>{text}</p>
    </div>
  );
}

// ---- pairing ---------------------------------------------------------------------------------------------------

const STEPS = ['Відкрийте адмінку tv.barvysta.com.ua на телефоні або компʼютері', 'Розділ «Телевізори», кнопка «Додати телевізор»', 'Введіть код із цього екрана, назву й сторінки'];

function Pairing({ onPaired }: { onPaired: () => void }) {
  const [code, setCode] = useState<{ code: string; expiresAt: number } | null>(null);
  const [now, setNow] = useState(Date.now());
  const [online, setOnline] = useState(navigator.onLine);

  useEffect(() => {
    let stop = false;
    let current: { code: string; expiresAt: number } | null = null;
    const step = async () => {
      if (!current || current.expiresAt <= Date.now()) {
        current = await pairStart();
        if (!stop) setCode(current);
      }
      if (!current) return setOnline(false);
      const r = await pairPoll(current.code);
      if (stop) return;
      setOnline(r !== 'offline');
      if (r === 'paired') onPaired();
      if (r === 'expired') current = null;
    };
    step();
    const t = setInterval(step, 3000);
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      stop = true;
      clearInterval(t);
      clearInterval(clock);
    };
  }, [onPaired]);

  const left = code ? Math.max(0, Math.round((code.expiresAt - now) / 1000)) : 0;
  const id = deviceId();
  return (
    <div className="pair">
      <section className="pair-left">
        <img src="/logo.png" alt="Barvysta" className="pair-logo" />
        <h1>Підключіть цей телевізор</h1>
        <ol>
          {STEPS.map((t, i) => (
            <li key={i}>
              <span>{i + 1}</span>
              <span>{t}</span>
            </li>
          ))}
        </ol>
      </section>
      <section className="pair-right">
        <div className="pair-card">
          <div className="pair-label">Код підключення</div>
          <div className="pair-code">
            {(code?.code ?? '······').split('').map((ch, i) => (
              <div key={i} style={{ marginRight: i === 2 ? 24 : 0 }}>
                {ch}
              </div>
            ))}
          </div>
          <div className="pair-wait">
            <span className="pair-dot" style={{ opacity: Math.floor(now / 1000) % 2 ? 0.25 : 1 }} />
            <span>{online ? 'Чекаємо підключення' : 'Немає мережі. Перевірте Wi-Fi'}</span>
          </div>
          <div className="pair-left-time">{code ? `Код діє ще ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}. Потім зʼявиться новий.` : ' '}</div>
        </div>
      </section>
      <footer className="pair-foot">
        <span>Barvysta TV {appVersion() ?? '(браузер)'}</span>
        <span>Мережа: {online ? 'підключено' : 'немає'}</span>
        <span>Пристрій …{id.slice(-4).toUpperCase()}</span>
        <span style={{ marginLeft: 'auto' }}>{location.host}</span>
      </footer>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
