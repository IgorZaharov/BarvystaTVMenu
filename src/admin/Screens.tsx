/** "Телевізори": the TVs with a live preview, their page lists, and add, replace, reload and remove. */
import { useEffect, useState } from 'react';
import { api, ApiError, ago, hhmm, megabytes, plural, type AdminData, type AdminScreen, type Me } from './api';
import { Preview } from './Preview';

const ONLINE_MS = 60_000;
const PAIR_ERRORS: Record<string, string> = {
  CODE_UNKNOWN: 'Код не знайдено. Перевірте код на екрані телевізора.',
  CODE_EXPIRED: 'Код застарів. Телевізор уже показує новий код, введіть його.',
  PAGE_UNKNOWN: 'Однієї зі сторінок уже немає. Оновіть сторінку адмінки.',
  VALIDATION: 'Перевірте код, назву й сторінки.',
};

type Dialog = { kind: 'add' } | { kind: 'pages'; screen: AdminScreen } | { kind: 'replace'; screen: AdminScreen } | null;

export function Screens({ me, data }: { me: Me; data: AdminData }) {
  const [dialog, setDialog] = useState<Dialog>(null);
  const [confirm, setConfirm] = useState<number | null>(null);
  const [sent, setSent] = useState<number | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, []);

  const screens = data.screens?.screens ?? [];
  const pages = data.pages ?? [];
  const pageName = (id: number) => pages.find((p) => p.id === id)?.name ?? '?';
  const unused = pages.filter((p) => p.published && !screens.some((s) => s.pageIds.includes(p.id)));
  // Server time at the last load, moved on by the local clock.
  const skew = data.screens ? data.screens.now - Date.now() : 0;
  const now = Date.now() + skew;

  const addUnused = async () => {
    const s = screens[0]!;
    await api(`/api/admin/screens/${s.id}`, {
      method: 'PUT',
      body: { name: s.name, pageIds: [...s.pageIds, ...unused.map((p) => p.id)], pageSeconds: s.pageSeconds, pageTimes: [...s.pageTimes, ...unused.map(() => null)] },
    });
    await data.reloadScreens();
  };
  const reload = async (s: AdminScreen) => {
    await api(`/api/admin/screens/${s.id}/command`, { body: { command: 'reload' } });
    setSent(s.id);
    setTimeout(() => setSent((x) => (x === s.id ? null : x)), 4000);
  };
  const remove = async (s: AdminScreen) => {
    await api(`/api/admin/screens/${s.id}`, { method: 'DELETE' });
    setConfirm(null);
    await data.reloadScreens();
  };

  return (
    <main className="screens">
      <div className="row gap14">
        <h1 className="h-display">Телевізори</h1>
        <span className="muted count">{plural(screens.length, 'телевізор', 'телевізори', 'телевізорів')}</span>
        <button type="button" className="btn-primary push" onClick={() => setDialog({ kind: 'add' })}>
          + Додати телевізор
        </button>
      </div>

      {unused.length && screens.length ? (
        <div className="tip">
          <span>
            <strong>Жоден телевізор не показує: {unused.map((p) => `«${p.name}»`).join(', ')}.</strong> Додайте їх до телевізора, і сторінки йтимуть по черзі.
          </span>
          <button type="button" className="btn-black" onClick={addUnused}>
            Додати до {screens[0]!.name}
          </button>
        </div>
      ) : null}

      <div className="tv-grid">
        {screens.map((s) => {
          const seenAgo = s.lastSeen === null ? null : now - s.lastSeen;
          const online = seenAgo !== null && seenAgo < ONLINE_MS;
          const fresh = s.lastSeen === null;
          const status = fresh ? 'Чекаємо приставку' : online ? 'Онлайн' : 'Офлайн';
          const multi = s.pageIds.length > 1;
          // The preview turns pages like the TV does, each for its own time.
          const k = multi ? pageAt(tick, s.pageTimes) : 0;
          const shown = pages.find((p) => p.id === s.pageIds[k]);
          return (
            <article className="tv" key={s.id}>
              <div className="tv-preview">
                <Preview page={shown?.live ?? null} menu={data.menu} settings={data.settings} media={data.media} width={446} active={false} />
                {multi ? (
                  <span className="tv-pos">
                    Сторінка {k + 1} з {s.pageIds.length}
                  </span>
                ) : null}
              </div>
              <div className="tv-body">
                <div className="row gap8">
                  <strong className="tv-name">{s.name}</strong>
                  <span className={'status push ' + (fresh ? 'is-new' : online ? 'is-on' : 'is-off')}>{status}</span>
                </div>
                <dl className="tv-facts">
                  <dt>Сторінки</dt>
                  <dd className="bold">{s.pageIds.map(pageName).join(' → ') || 'немає'}</dd>
                  <dt>Час</dt>
                  <dd>{multi ? s.pageTimes.map(duration).join(' → ') : 'одна сторінка, без зміни'}</dd>
                  <dt>Пристрій</dt>
                  <dd>{[s.device ? `…${s.device}` : null, s.appVersion ? `застосунок ${s.appVersion}` : 'браузер', s.resolution].filter(Boolean).join(' · ')}</dd>
                  <dt>Звʼязок</dt>
                  <dd className={online || fresh ? '' : 'warn'}>
                    {fresh
                      ? 'ще не було'
                      : online
                        ? ago(seenAgo!) + (s.current ? '' : ', завантажує нову версію')
                        : `немає звʼязку ${ago(seenAgo!).replace(' тому', '')}` + (s.shownSince ? `, показує версію від ${hhmm(s.shownSince)}` : '')}
                  </dd>
                  <dt>Офлайн-копія</dt>
                  <dd>{!s.offline ? '—' : s.offline.ready ? `готова · ${megabytes(s.offline.bytes)}` : `завантажується: бракує ${plural(s.offline.missing, 'файлу', 'файлів', 'файлів')}`}</dd>
                </dl>
                {confirm === s.id ? (
                  <div className="confirm" role="alert">
                    <span className="bold">Видалити {s.name}? Телевізор забуде сторінки й покаже новий код підключення.</span>
                    <div className="row gap8">
                      <button type="button" className="btn-danger" onClick={() => remove(s)}>
                        Видалити
                      </button>
                      <button type="button" className="btn" onClick={() => setConfirm(null)}>
                        Скасувати
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="tv-actions">
                    <button type="button" className="btn-sm strong" onClick={() => setDialog({ kind: 'pages', screen: s })}>
                      Сторінки й час
                    </button>
                    <button type="button" className="btn-sm" onClick={() => reload(s)} disabled={sent === s.id}>
                      {sent === s.id ? 'Надіслано' : 'Перезавантажити'}
                    </button>
                    <button type="button" className="btn-sm" onClick={() => setDialog({ kind: 'replace', screen: s })}>
                      Замінити пристрій
                    </button>
                    <button
                      type="button"
                      className="btn-sm danger"
                      onClick={() => setConfirm(s.id)}
                      disabled={me.role !== 'owner'}
                      title={me.role !== 'owner' ? 'Видаляє телевізор лише власник' : undefined}
                    >
                      Видалити
                    </button>
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>

      <div className="howto">
        <strong>Як підключити новий телевізор</strong>
        {[
          'Встановіть застосунок Barvysta TV на приставку й підключіть її до телевізора.',
          'Увімкніть приставку. Застосунок відкриється сам і покаже код із 6 символів.',
          'Натисніть «Додати телевізор», введіть код, назву й виберіть сторінки.',
        ].map((t, i) => (
          <div className="row gap12 top-align" key={i}>
            <span className="num">{i + 1}</span>
            <span>{t}</span>
          </div>
        ))}
      </div>

      {dialog ? <ScreenDialog dialog={dialog} data={data} unused={unused.map((p) => p.id)} nextName={`TV ${screens.length + 1}`} onClose={() => setDialog(null)} /> : null}
    </main>
  );
}

function ScreenDialog({ dialog, data, unused, nextName, onClose }: { dialog: NonNullable<Dialog>; data: AdminData; unused: number[]; nextName: string; onClose: () => void }) {
  const editing = dialog.kind === 'pages' ? dialog.screen : null;
  const firstPage = data.pages?.find((p) => p.published)?.id;
  const [code, setCode] = useState('');
  const [name, setName] = useState(editing?.name ?? nextName);
  const [sel, setSel] = useState<number[]>(editing?.pageIds ?? (unused.length ? unused : firstPage ? [firstPage] : []));
  const sec = editing?.pageSeconds ?? 30;
  // Seconds per page id. A page added in the dialog starts with the TV's default time.
  const [times, setTimes] = useState<Record<number, number>>(() => Object.fromEntries((editing?.pageIds ?? []).map((id, i) => [id, editing!.pageTimes[i] ?? sec])));
  const timeOf = (id: number) => times[id] ?? sec;
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  const title = dialog.kind === 'add' ? 'Додати телевізор' : dialog.kind === 'pages' ? `Сторінки: ${dialog.screen.name}` : `Замінити пристрій: ${dialog.screen.name}`;
  const needCode = dialog.kind !== 'pages';

  const save = async () => {
    if (needCode && code.length !== 6) return setErr('Введіть усі 6 символів коду з екрана телевізора.');
    if (dialog.kind !== 'replace' && !sel.length) return setErr('Виберіть хоча б одну сторінку.');
    if (dialog.kind !== 'replace' && !name.trim()) return setErr('Введіть назву телевізора.');
    setBusy(true);
    try {
      const pageTimes = sel.map(timeOf);
      if (dialog.kind === 'add') await api('/api/admin/screens', { body: { code, name, pageIds: sel, pageSeconds: sec, pageTimes } });
      else if (dialog.kind === 'pages') await api(`/api/admin/screens/${dialog.screen.id}`, { method: 'PUT', body: { name, pageIds: sel, pageSeconds: sec, pageTimes } });
      else await api(`/api/admin/screens/${dialog.screen.id}/replace`, { body: { code } });
      await data.reloadScreens();
      onClose();
    } catch (e) {
      setErr(e instanceof ApiError ? (PAIR_ERRORS[e.code] ?? `Помилка: ${e.code}`) : 'Немає звʼязку із сервером.');
    } finally {
      setBusy(false);
    }
  };

  const hint =
    dialog.kind === 'add'
      ? 'Код показує телевізор, якого ще немає в списку. Код діє 15 хвилин.'
      : dialog.kind === 'replace'
        ? 'Нова приставка отримає ту саму назву й сторінки. Стара приставка покаже код підключення.'
        : 'Сторінки йдуть по черзі в порядку номерів, кожна стільки часу, скільки вказано. Зміни зʼявляться на телевізорі за 15 с.';

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="dlg-title" className="dialog">
        <h2 id="dlg-title">{title}</h2>
        {needCode ? (
          <div className="field">
            <label htmlFor="f-code">Код з екрана телевізора</label>
            <input
              id="f-code"
              className="input-code"
              value={code}
              autoFocus
              autoComplete="off"
              maxLength={6}
              onChange={(e) => {
                setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6));
                setErr('');
              }}
            />
          </div>
        ) : null}
        {dialog.kind !== 'replace' ? (
          <>
            <div className="field">
              <label htmlFor="f-name">Назва</label>
              <input id="f-name" className="input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
            </div>
            <fieldset className="field">
              <legend>Сторінки, по черзі{sel.length > 1 ? ', і час кожної' : ''}</legend>
              {(data.pages ?? []).map((p) => {
                const i = sel.indexOf(p.id);
                return (
                  <label key={p.id} className={'opt' + (i >= 0 ? ' is-on' : '')}>
                    <input
                      type="checkbox"
                      checked={i >= 0}
                      onChange={() => {
                        setSel(i >= 0 ? sel.filter((x) => x !== p.id) : [...sel, p.id]);
                        setErr('');
                      }}
                    />
                    <span className="grow">
                      {p.name}
                      {!p.published ? <span className="muted"> (не опублікована)</span> : null}
                    </span>
                    {i >= 0 && sel.length > 1 ? (
                      <select
                        className="time-select"
                        aria-label={`Час сторінки «${p.name}»`}
                        value={timeOf(p.id)}
                        onChange={(e) => setTimes({ ...times, [p.id]: Number(e.target.value) })}
                      >
                        {TIMES.map((t) => (
                          <option key={t} value={t}>
                            {duration(t)}
                          </option>
                        ))}
                      </select>
                    ) : null}
                    {i >= 0 ? <span className="badge-num">{i + 1}</span> : null}
                  </label>
                );
              })}
            </fieldset>
          </>
        ) : null}
        <div className={err ? 'error-text' : 'muted'} role={err ? 'alert' : undefined}>
          {err || hint}
        </div>
        <div className="row gap10 end">
          <button type="button" className="btn" onClick={onClose}>
            Скасувати
          </button>
          <button type="button" className="btn-primary" onClick={save} disabled={busy}>
            {dialog.kind === 'add' ? 'Підключити' : dialog.kind === 'replace' ? 'Замінити' : 'Зберегти'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** The times an admin can pick for a page. */
const TIMES = [10, 15, 20, 30, 45, 60, 90, 120, 180, 300, 600];

/** 45 → "45 с", 90 → "1,5 хв", 120 → "2 хв". */
function duration(s: number): string {
  if (s < 60) return `${s} с`;
  return `${String(s / 60).replace('.', ',')} хв`;
}

/** Which page shows `t` seconds after the start, when page i stays `times[i]` seconds. */
function pageAt(t: number, times: number[]): number {
  const total = times.reduce((a, b) => a + b, 0);
  if (!total) return 0;
  let left = t % total;
  for (const [i, s] of times.entries()) {
    if (left < s) return i;
    left -= s;
  }
  return 0;
}
