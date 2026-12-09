/**
 * "Сторінки меню": categories on the left, the page with its columns and cards in the middle, the selected card on the
 * right. Every change is saved to the draft at once; "Опублікувати" in the header sends drafts to the TVs.
 * Order: drag a card by ⋮⋮, or the buttons ↑↓ (order) and ←→ (other column). Rows and slides: ↑↓.
 */
import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { additionGroups } from '../board/additions';
import { arrange, toEntries, type Entry } from '../board/entries';
import { boardPrice } from '../board/format';
import { videoId, type MediaList, type Menu, type MenuItem } from '../board/menu';
import { seasonCategory } from '../board/resolve';
import { SEASON_TITLE, seasonOf, type Season } from '../board/season';
import type { AddonKind, BoardSettings, Page, Section, SeasonChoice } from '../board/types';
import { PAGE_TEMPLATES, SEED_PAGES, type PageTemplate } from '../board/seed';
import { api, ApiError, hhmm, type AdminData, type AdminPage, type Me } from './api';
import { Dialog } from './Dialog';
import { Preview } from './Preview';

const MAX_CARDS = 8;
const KIND: Record<Section['type'], string> = {
  sizes: 'Таблиця розмірів',
  list: 'Список',
  addons: 'Додатки',
  slides: 'Слайд-шоу',
  video: 'Відео',
  season: 'Сезонне меню',
  banner: 'Банер',
  note: 'Примітка',
};
const ADDON_NAME: Record<AddonKind, string> = { bean: 'Зерно', milk: 'Молоко', syrup: 'Сироп', extras: 'Додатки до напою' };
const COLUMN_KINDS = [
  { label: 'Широка', value: { width: 1 } },
  { label: 'Середня', value: { width: 0.64 } },
  { label: 'Для карток, 456 px', value: { width: 0.5, px: 456 } },
] as const;

type Selection = { kind: 'section'; id: string } | { kind: 'column'; index: number } | null;

const newId = () => 's' + Math.random().toString(36).slice(2, 9);
const sectionTitle = (s: Section) => (s.type === 'note' ? s.text : s.type === 'season' ? s.title || 'Сезон за вибором сторінки' : s.title) || KIND[s.type];
const columnLabel = (c: Page['columns'][number]) => (c.px ? `${c.px} px` : c.width >= 1 ? 'широка' : 'середня');
const entryPrice = (e: Entry) =>
  e.sizes
    ? Object.entries(e.sizes)
        .map(([k, v]) => `${k} ${boardPrice(v!)}`)
        .join(' · ')
    : e.price !== null
      ? boardPrice(e.price)
      : '';

export function Editor({ me, data }: { me: Me; data: AdminData }) {
  const { menu, media, settings, pages } = data;
  const [pageId, setPageId] = useState<number | null>(null);
  const [drafts, setDrafts] = useState<Record<number, Page>>({});
  const [sel, setSel] = useState<Selection>(null);
  const [save, setSave] = useState<'saved' | 'saving' | 'error'>('saved');
  const [msg, setMsg] = useState('');
  const [adding, setAdding] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pending = useRef<{ id: number; page: Page } | null>(null);

  const current: AdminPage | undefined = pages?.find((p) => p.id === pageId) ?? pages?.[0];
  const page = current ? (drafts[current.id] ?? current.draft) : null;

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    setSave('saving');
    try {
      await api(`/api/admin/pages/${p.id}`, { method: 'PUT', body: { page: p.page } });
      setSave('saved');
      await data.reloadPages();
    } catch {
      setSave('error');
    }
  }, [data]);
  useEffect(() => () => void flush(), [flush]);

  /** Changes the draft of the current page and saves it 0.7 s later. */
  const change = (fn: (p: Page) => void) => {
    if (!current || !page) return;
    const next = structuredClone(page);
    fn(next);
    setDrafts((d) => ({ ...d, [current.id]: next }));
    pending.current = { id: current.id, page: next };
    setSave('saving');
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 700);
  };

  const pick = async (id: number) => {
    await flush();
    setPageId(id);
    setSel(null);
    setMsg('');
  };
  const addPage = async (name: string, template?: PageTemplate) => {
    await flush();
    const r = await api<{ id: number }>('/api/admin/pages', { body: template ? { name, template } : { name } });
    await data.reloadPages();
    setPageId(r.id);
    setSel(template ? null : { kind: 'column', index: 0 });
  };

  // ---- cards ----

  const where = (id: string) => {
    if (!page) return null;
    for (const [ci, c] of page.columns.entries()) {
      const i = c.sections.findIndex((s) => s.id === id);
      if (i >= 0) return { ci, i };
    }
    return null;
  };
  const move = (id: string, toCol: number, toIndex: number) =>
    change((p) => {
      const ci = p.columns.findIndex((c) => c.sections.some((s) => s.id === id));
      if (ci < 0 || !p.columns[toCol]) return;
      const from = p.columns[ci]!.sections;
      const i = from.findIndex((s) => s.id === id);
      if (ci !== toCol && p.columns[toCol]!.sections.length >= MAX_CARDS) return setMsg(`У колонці вже ${MAX_CARDS} карток.`);
      const [s] = from.splice(i, 1);
      const to = p.columns[toCol]!.sections;
      to.splice(Math.max(0, Math.min(ci === toCol && toIndex > i ? toIndex - 1 : toIndex, to.length)), 0, s!);
    });
  const addCard = (type: Section['type']) => {
    if (!page || !menu) return;
    const cats = menu.categories.filter((c) => !seasonOf(c.name) && (settings?.shownCategories.includes(c.id) ?? true));
    const firstCat = cats[0]?.id ?? menu.categories[0]?.id ?? 0;
    const extras = menu.categories.find((c) => /^додатки$/iu.test(c.name.trim()))?.id;
    const videos = (media?.videos ?? []).map((v) => videoId(v.url)).filter((x): x is string => !!x);
    const id = newId();
    const base = { id, order: [], hidden: [] };
    const s: Section | null =
      type === 'slides'
        ? { ...base, type, title: 'Слайд-шоу', source: { kind: 'category', categoryId: firstCat }, interval: 6, logo: true, zoom: true }
        : type === 'video'
          ? videos.length
            ? { id, type, title: 'Відео', videos, logo: true }
            : null
          : type === 'sizes'
            ? { ...base, type, title: 'Кава', categoryIds: [firstCat] }
            : type === 'list'
              ? { ...base, type, title: 'Список', style: 'rows', categoryIds: [firstCat] }
              : type === 'addons'
                ? { id, type, title: 'Додатки', groups: ['bean', 'milk', 'syrup', 'extras'], extrasCategoryId: extras, hidden: [] }
                : type === 'season'
                  ? { ...base, type, title: '' }
                  : type === 'banner'
                    ? { id, type, title: 'Наше меню онлайн', text: 'app.barvysta.com.ua' }
                    : { id, type: 'note', text: 'Ціни в гривнях.', logo: true };
    if (!s) return setMsg('Немає відео в папці застосунку. Додайте відео в Google Drive або надішліть боту.');
    const selected = sel?.kind === 'column' ? sel.index : sel?.kind === 'section' ? where(sel.id)?.ci : undefined;
    const target = selected ?? (type === 'slides' || type === 'video' ? page.columns.length - 1 : 0);
    if (page.columns[target]!.sections.length >= MAX_CARDS) return setMsg(`У колонці вже ${MAX_CARDS} карток. Виберіть іншу колонку.`);
    change((p) => void p.columns[target]!.sections.push(s));
    setSel({ kind: 'section', id });
    setMsg('');
  };

  // Drag and drop between columns (the buttons do the same without a mouse).
  const dragId = useRef<string | null>(null);
  const onDrop = (e: DragEvent, ci: number, index: number) => {
    e.preventDefault();
    e.stopPropagation();
    if (dragId.current) move(dragId.current, ci, index);
    dragId.current = null;
  };

  if (!pages || !menu || !settings) return <main className="editor-loading muted">Завантажуємо сторінки й меню…</main>;

  const showing = (data.screens?.screens ?? []).filter((s) => current && s.pageIds.includes(current.id));
  const shownOn = showing.map((s) => s.name);
  // TVs that show only this page: after a delete they have no page.
  const onlyOn = showing.filter((s) => s.pageIds.length === 1).map((s) => s.name);
  const selected = sel?.kind === 'section' ? page?.columns.flatMap((c) => c.sections).find((s) => s.id === sel.id) : undefined;

  return (
    <div className="editor">
      <Categories menu={menu} settings={settings} pages={pages} onChange={data.setSettings} />

      <main className="editor-main">
        <div className="row gap6 wrap">
          {pages.map((p) => (
            <button key={p.id} type="button" className={'tab' + (p.id === current?.id ? ' is-on' : '')} onClick={() => pick(p.id)} aria-pressed={p.id === current?.id}>
              {p.name}
              {p.dirty ? <span className="tab-dot" title="Є неопубліковані зміни" /> : null}
            </button>
          ))}
          <button type="button" className="tab-add" onClick={() => setAdding(true)}>
            + Сторінка
          </button>
          <span className="chip-pink push">{save === 'saving' ? 'Зберігаємо…' : save === 'error' ? 'Не збережено. Перевірте мережу' : current?.dirty ? 'Чернетка: не опубліковано' : 'Опубліковано'}</span>
        </div>
        {current && page ? (
          <>
            <div className="row gap8 muted">
              <span>Показують:</span>
              <strong className="ink">{shownOn.length ? shownOn.join(', ') : 'жоден телевізор'}</strong>
              <a href="#/tvs" className="link">
                Змінити
              </a>
            </div>
            <Preview page={page} menu={menu} settings={settings} media={media} width={720} />
            <div className="row gap10 baseline">
              <h2 className="h-small">Колонки й картки</h2>
              <span className="muted">Тягніть за ⋮⋮ або кнопками: ↑↓ порядок, ←→ інша колонка</span>
            </div>
            <div className="cols" style={{ gridTemplateColumns: `repeat(${page.columns.length}, minmax(0, 1fr))` }}>
              {page.columns.map((c, ci) => (
                <div key={ci} className={'col' + (sel?.kind === 'column' && sel.index === ci ? ' is-sel' : '')} onDragOver={(e) => e.preventDefault()} onDrop={(e) => onDrop(e, ci, c.sections.length)}>
                  <button type="button" className="col-head" onClick={() => setSel({ kind: 'column', index: ci })}>
                    Колонка {ci + 1} · {columnLabel(c)}
                    {c.title ? ` · «${c.title}»` : ''}
                  </button>
                  {c.sections.map((s, i) => {
                    const on = sel?.kind === 'section' && sel.id === s.id;
                    return (
                      <div
                        key={s.id}
                        className={'card-item' + (on ? ' is-sel' : '')}
                        draggable
                        onDragStart={() => (dragId.current = s.id)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => onDrop(e, ci, i)}
                      >
                        <button type="button" className="card-pick" onClick={() => setSel({ kind: 'section', id: s.id })} aria-pressed={on}>
                          <span aria-hidden="true" className="grip">
                            ⋮⋮
                          </span>
                          <span className="ellipsis bold">{sectionTitle(s)}</span>
                        </button>
                        <div className="row gap4">
                          <span className="card-kind">{KIND[s.type]}</span>
                          <button type="button" className="mv" aria-label="Вище" disabled={i === 0} onClick={() => move(s.id, ci, i - 1)}>
                            ↑
                          </button>
                          <button type="button" className="mv" aria-label="Нижче" disabled={i === c.sections.length - 1} onClick={() => move(s.id, ci, i + 2)}>
                            ↓
                          </button>
                          <button type="button" className="mv" aria-label="У колонку ліворуч" disabled={ci === 0} onClick={() => move(s.id, ci - 1, page.columns[ci - 1]!.sections.length)}>
                            ←
                          </button>
                          <button type="button" className="mv" aria-label="У колонку праворуч" disabled={ci === page.columns.length - 1} onClick={() => move(s.id, ci + 1, page.columns[ci + 1]!.sections.length)}>
                            →
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {!c.sections.length ? <div className="col-empty muted small">Порожня колонка</div> : null}
                </div>
              ))}
            </div>
            <div className="row gap8 add-row">
              <button type="button" className="btn-dashed grow" onClick={() => addCard('slides')}>
                + Картка слайд-шоу
              </button>
              <button type="button" className="btn-dashed grow" onClick={() => addCard('video')}>
                + Картка відео
              </button>
              <select
                className="btn-dashed"
                aria-label="Додати іншу картку"
                value=""
                onChange={(e) => {
                  if (e.target.value) addCard(e.target.value as Section['type']);
                }}
              >
                <option value="">+ Інша картка…</option>
                {(['sizes', 'list', 'addons', 'season', 'banner', 'note'] as const).map((t) => (
                  <option key={t} value={t}>
                    {KIND[t]}
                  </option>
                ))}
              </select>
            </div>
            {msg ? (
              <div className="note-warn" role="alert">
                {msg}
              </div>
            ) : null}
          </>
        ) : (
          <div className="muted">Сторінок ще немає. Натисніть «+ Сторінка».</div>
        )}
      </main>

      {adding ? <NewPageDialog me={me} pages={pages ?? []} onCreate={addPage} onClose={() => setAdding(false)} /> : null}

      <aside className="inspector">
        {current && page ? (
          selected ? (
            <SectionInspector
              key={selected.id}
              s={selected}
              page={page}
              menu={menu}
              media={media}
              settings={settings}
              onChange={(next) => change((p) => p.columns.forEach((c) => (c.sections = c.sections.map((x) => (x.id === next.id ? next : x)))))}
              onPage={(fn) => change(fn)}
              onDelete={() => {
                change((p) => p.columns.forEach((c) => (c.sections = c.sections.filter((x) => x.id !== selected.id))));
                setSel(null);
              }}
            />
          ) : sel?.kind === 'column' && page.columns[sel.index] ? (
            <ColumnInspector key={sel.index} index={sel.index} page={page} onChange={change} onSelect={setSel} />
          ) : (
            <PageInspector
              key={current.id}
              current={current}
              page={page}
              shownOn={shownOn}
              onlyOn={onlyOn}
              onChange={change}
              onRollback={async (version) => {
                await flush();
                await api(`/api/admin/pages/${current.id}/rollback`, { body: { version } });
                setDrafts(({ [current.id]: _, ...rest }) => rest);
                await data.reloadPages();
              }}
              onBeforeDelete={async () => {
                // A pending save of this page would fail after the delete.
                if (pending.current?.id === current.id) {
                  clearTimeout(timer.current);
                  pending.current = null;
                }
                await flush();
              }}
              onDeleted={async () => {
                setDrafts(({ [current.id]: _, ...rest }) => rest);
                setPageId(null);
                setSel(null);
                setSave('saved');
                await Promise.all([data.reloadPages(), data.reloadScreens()]);
              }}
            />
          )
        ) : null}
      </aside>
    </div>
  );
}

// ---- categories --------------------------------------------------------------------------------------------------

function Categories({ menu, settings, pages, onChange }: { menu: Menu; settings: BoardSettings; pages: AdminPage[]; onChange: (s: BoardSettings) => void }) {
  const count = (id: number) => menu.items.filter((i) => i.categoryId === id).length;
  const usedOn = (id: number) =>
    pages.filter((p) =>
      p.draft.columns.some((c) =>
        c.sections.some((s) => ((s.type === 'sizes' || s.type === 'list') && s.categoryIds.includes(id)) || (s.type === 'slides' && s.source.kind === 'category' && s.source.categoryId === id) || (s.type === 'addons' && s.extrasCategoryId === id)),
      ),
    ).length;
  const cats = menu.categories.filter((c) => !seasonOf(c.name)).sort((a, b) => a.sort - b.sort);
  const now = seasonCategory(menu, 'auto');
  return (
    <aside className="cats">
      <div className="bold big">Категорії з Poster</div>
      <div className="muted cats-help">Вимкнена категорія не показується на жодному TV. Нова категорія з Poster спочатку вимкнена.</div>
      {cats.map((c) => {
        const on = settings.shownCategories.includes(c.id);
        const used = usedOn(c.id);
        return (
          <label key={c.id} className="cat">
            <input type="checkbox" checked={on} onChange={() => onChange({ ...settings, shownCategories: on ? settings.shownCategories.filter((x) => x !== c.id) : [...settings.shownCategories, c.id] })} />
            <span className={'ellipsis grow' + (on ? '' : ' muted')}>{c.name}</span>
            <span className="muted small num-tab">{count(c.id)}</span>
            <span className={'mini-chip' + (used ? (on ? ' is-used' : ' is-warn') : '')}>{used ? (on ? `на ${used} стор.` : 'вимкнена!') : 'не на TV'}</span>
          </label>
        );
      })}
      <div className="bold cats-season">Сезонне меню</div>
      <div className="muted cats-help">Сезон змінюється за датами, як у застосунку: зима з 1.12, літо з 1.06, осінь з 1.09. Вибір сезону для сторінки: картка «Сезонне меню».</div>
      {(['winter', 'autumn', 'summer'] as Season[]).map((s) => {
        const cat = menu.categories.find((c) => seasonOf(c.name) === s);
        const state = !cat ? 'немає в меню' : cat.id === now?.id ? 'зараз' : cat.shown === false ? 'поза датами' : 'є в меню';
        return (
          <div key={s} className="cat">
            <span className="season-dot" style={{ background: cat?.id === now?.id ? '#E01778' : '#D6CEC7' }} />
            <span className="grow">{SEASON_TITLE[s]}</span>
            <span className="muted small">{cat ? count(cat.id) : 0}</span>
            <span className={'mini-chip' + (state === 'зараз' ? ' is-used' : '')}>{state}</span>
          </div>
        );
      })}
    </aside>
  );
}

// ---- inspectors --------------------------------------------------------------------------------------------------

function PageInspector({
  current,
  page,
  shownOn,
  onlyOn,
  onChange,
  onRollback,
  onBeforeDelete,
  onDeleted,
}: {
  current: AdminPage;
  page: Page;
  shownOn: string[];
  onlyOn: string[];
  onChange: (fn: (p: Page) => void) => void;
  onRollback: (v: number) => void;
  onBeforeDelete: () => Promise<void>;
  onDeleted: () => void;
}) {
  const [history, setHistory] = useState<{ version: number; publishedAt: number }[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    api<{ version: number; publishedAt: number }[]>(`/api/admin/pages/${current.id}/history`).then(setHistory, () => setHistory([]));
  }, [current.id, current.version]);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    setBusy(true);
    setErr('');
    try {
      await onBeforeDelete();
      await api(`/api/admin/pages/${current.id}`, { method: 'DELETE' });
      setAsking(false);
      onDeleted();
    } catch {
      setErr('Не вдалося видалити. Перевірте мережу й спробуйте ще раз.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div>
        <div className="muted small bold">Сторінка</div>
        <div className="insp-title">{page.name}</div>
      </div>
      <div className="field">
        <label htmlFor="f-pname">Назва сторінки</label>
        <input id="f-pname" className="input" maxLength={40} value={page.name} onChange={(e) => onChange((p) => void (p.name = e.target.value || ' '))} />
      </div>
      <div className="info">Виберіть картку в колонках, щоб її налаштувати, або назву колонки, щоб змінити її ширину й заголовок.</div>
      <div className="field">
        <span className="bold">Опубліковані версії</span>
        {history === null ? (
          <span className="muted">Завантажуємо…</span>
        ) : history.length ? (
          history.map((h) => (
            <div key={h.version} className="row gap8 hist">
              <span className="grow">
                Версія {h.version} · {new Date(h.publishedAt).toLocaleDateString('uk-UA')} {hhmm(h.publishedAt)}
              </span>
              <button type="button" className="btn-sm" onClick={() => onRollback(h.version)}>
                У чернетку
              </button>
            </div>
          ))
        ) : (
          <span className="muted">{current.published ? 'Історії ще немає.' : 'Ще не опублікована.'}</span>
        )}
        <span className="muted small">«У чернетку» повертає стару версію в чернетку. Щоб телевізори її показали, натисніть «Опублікувати».</span>
      </div>
      <button type="button" className="btn-sm danger start" onClick={() => setAsking(true)}>
        Видалити сторінку
      </button>
      {asking ? (
        <Dialog title={`Видалити сторінку «${page.name}»?`} okLabel="Видалити" danger busy={busy} error={err} onOk={remove} onClose={() => (setAsking(false), setErr(''))}>
          <p className="m0">Сторінка та її опубліковані версії зникнуть. Повернути їх не можна.</p>
          {shownOn.length ? (
            <div className="note-warn">
              Її показують: <strong>{shownOn.join(', ')}</strong>.
              {onlyOn.length < shownOn.length ? ' Після видалення телевізори з іншими сторінками покажуть їх.' : ''}
              {onlyOn.length ? ` ${onlyOn.join(', ')} залишиться без сторінок, поки ви не виберете нові в розділі «Телевізори».` : ''}
            </div>
          ) : null}
        </Dialog>
      ) : null}
    </>
  );
}

const TEMPLATES = Object.keys(PAGE_TEMPLATES) as PageTemplate[];

/** «+ Сторінка»: the name and what the page starts from. The owner can start from a mockup page. */
function NewPageDialog({ me, pages, onCreate, onClose }: { me: Me; pages: AdminPage[]; onCreate: (name: string, template?: PageTemplate) => Promise<void>; onClose: () => void }) {
  const owner = me.role === 'owner';
  const taken = new Set(pages.map((p) => p.name));
  const free = (base: string) => {
    let name = base;
    for (let k = 2; taken.has(name); k++) name = `${base} ${k}`;
    return name;
  };
  const [from, setFrom] = useState<PageTemplate | ''>('');
  const [name, setName] = useState(() => free('Сторінка'));
  const [named, setNamed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const pick = (t: PageTemplate | '') => {
    setFrom(t);
    // Until the admin types a name, the name follows the choice.
    if (!named) setName(free(t ? SEED_PAGES[PAGE_TEMPLATES[t]]!.name : 'Сторінка'));
  };
  const create = async () => {
    if (!name.trim()) return setErr('Введіть назву сторінки.');
    setBusy(true);
    try {
      await onCreate(name.trim(), from || undefined);
      onClose();
    } catch {
      setErr('Не вдалося створити сторінку. Перевірте мережу й спробуйте ще раз.');
      setBusy(false);
    }
  };
  return (
    <Dialog title="Нова сторінка" okLabel="Створити" busy={busy} error={err} onOk={create} onClose={onClose}>
      <div className="field">
        <label htmlFor="f-newname">Назва</label>
        <input id="f-newname" className="input" maxLength={40} value={name} onChange={(e) => (setName(e.target.value), setNamed(true), setErr(''))} />
      </div>
      <fieldset className="field">
        <legend>Почати з</legend>
        <label className={'opt' + (from === '' ? ' is-on' : '')}>
          <input type="radio" name="from" checked={from === ''} onChange={() => pick('')} />
          <span className="grow">Порожня сторінка: 3 колонки без карток</span>
        </label>
        {TEMPLATES.map((t) => (
          <label key={t} className={'opt' + (from === t ? ' is-on' : '') + (owner ? '' : ' is-off')} title={owner ? undefined : 'Шаблони доступні лише власнику'}>
            <input type="radio" name="from" checked={from === t} disabled={!owner} onChange={() => pick(t)} />
            <span className="grow">Шаблон «{SEED_PAGES[PAGE_TEMPLATES[t]]!.name}»: сторінка {PAGE_TEMPLATES[t] + 1} з макета</span>
          </label>
        ))}
      </fieldset>
      <div className="muted">{owner ? 'Нова сторінка зʼявиться як чернетка. Телевізори її не покажуть, доки ви її не опублікуєте й не додасте до телевізора.' : 'Шаблони доступні лише власнику. Нова сторінка зʼявиться як чернетка.'}</div>
    </Dialog>
  );
}

function ColumnInspector({ index, page, onChange, onSelect }: { index: number; page: Page; onChange: (fn: (p: Page) => void) => void; onSelect: (s: Selection) => void }) {
  const c = page.columns[index]!;
  const kind = COLUMN_KINDS.findIndex((k) => ('px' in k.value ? c.px === k.value.px : !c.px && c.width === k.value.width));
  return (
    <>
      <div>
        <div className="muted small bold">Колонка</div>
        <div className="insp-title">Колонка {index + 1}</div>
      </div>
      <div className="field">
        <label htmlFor="f-ctitle">Великий заголовок над колонкою</label>
        <input id="f-ctitle" className="input" maxLength={60} placeholder="Без заголовка" value={c.title ?? ''} onChange={(e) => onChange((p) => void (p.columns[index]!.title = e.target.value || undefined))} />
      </div>
      <fieldset className="field">
        <legend>Ширина</legend>
        {COLUMN_KINDS.map((k, i) => (
          <label key={k.label} className={'opt' + (i === kind ? ' is-on' : '')}>
            <input
              type="radio"
              name="colw"
              checked={i === kind}
              onChange={() =>
                onChange((p) => {
                  const col = p.columns[index]!;
                  col.width = k.value.width;
                  if ('px' in k.value) col.px = k.value.px;
                  else delete col.px;
                })
              }
            />
            <span>{k.label}</span>
          </label>
        ))}
      </fieldset>
      <div className="row gap8">
        <button type="button" className="btn-sm" disabled={page.columns.length >= 3} onClick={() => onChange((p) => void p.columns.splice(index + 1, 0, { width: 1, sections: [] }))}>
          + Колонка праворуч
        </button>
        <button
          type="button"
          className="btn-sm danger"
          disabled={page.columns.length <= 1 || c.sections.length > 0}
          title={c.sections.length ? 'Спочатку перенесіть або видаліть картки' : undefined}
          onClick={() => {
            onChange((p) => void p.columns.splice(index, 1));
            onSelect(null);
          }}
        >
          Видалити колонку
        </button>
      </div>
    </>
  );
}

/** A list of menu rows (or slides) with a show switch and ↑↓ order. */
function RowList({ label, entries, order, hidden, onChange, images }: { label: string; entries: Entry[]; order: string[]; hidden: string[]; onChange: (v: { order: string[]; hidden: string[] }) => void; images?: boolean }) {
  const all = arrange(entries, order, []);
  const keys = all.map((e) => e.key);
  const swap = (i: number, j: number) => {
    const k = [...keys];
    [k[i], k[j]] = [k[j]!, k[i]!];
    onChange({ order: k, hidden });
  };
  return (
    <div className="field">
      <span className="bold">
        {label} ({all.filter((e) => !hidden.includes(e.key)).length})
      </span>
      {!all.length ? <span className="muted">У цій категорії немає товарів.</span> : null}
      {all.map((e, i) => {
        const on = !hidden.includes(e.key);
        return (
          <div key={e.key} className="rowitem">
            <input type="checkbox" checked={on} aria-label={e.name} onChange={() => onChange({ order: keys, hidden: on ? [...hidden, e.key] : hidden.filter((x) => x !== e.key) })} />
            {images ? <img src={e.image ?? '/logo.png'} alt="" className="thumb" style={{ opacity: on ? 1 : 0.4 }} /> : null}
            <span className={'grow' + (on ? '' : ' muted')}>{e.name}</span>
            <span className="bold num-tab small nowrap">{entryPrice(e)}</span>
            <button type="button" className="mv" aria-label="Вище" disabled={i === 0} onClick={() => swap(i, i - 1)}>
              ↑
            </button>
            <button type="button" className="mv" aria-label="Нижче" disabled={i === all.length - 1} onClick={() => swap(i, i + 1)}>
              ↓
            </button>
          </div>
        );
      })}
    </div>
  );
}

function CategoryPicker({ menu, settings, ids, onChange }: { menu: Menu; settings: BoardSettings; ids: number[]; onChange: (ids: number[]) => void }) {
  const cats = menu.categories.filter((c) => !seasonOf(c.name)).sort((a, b) => a.sort - b.sort);
  return (
    <fieldset className="field">
      <legend>Категорії Poster</legend>
      <div className="catpick">
        {cats.map((c) => {
          const on = ids.includes(c.id);
          return (
            <label key={c.id} className={'pill' + (on ? ' is-on' : '')}>
              <input type="checkbox" checked={on} disabled={on && ids.length === 1} onChange={() => onChange(on ? ids.filter((x) => x !== c.id) : [...ids, c.id])} />
              {c.name}
              {on && !settings.shownCategories.includes(c.id) ? ' (вимкнена)' : ''}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function SectionInspector({
  s,
  page,
  menu,
  media,
  settings,
  onChange,
  onPage,
  onDelete,
}: {
  s: Section;
  page: Page;
  menu: Menu;
  media: MediaList | null;
  settings: BoardSettings;
  onChange: (s: Section) => void;
  onPage: (fn: (p: Page) => void) => void;
  onDelete: () => void;
}) {
  const itemsOf = (ids: number[]): MenuItem[] => menu.items.filter((i) => ids.includes(i.categoryId));
  const season = seasonCategory(menu, page.season);
  const titleField = (label: string) =>
    'title' in s ? (
      <div className="field">
        <label htmlFor="f-title">{label}</label>
        <input id="f-title" className="input" maxLength={60} value={s.title} onChange={(e) => onChange({ ...s, title: e.target.value } as Section)} />
      </div>
    ) : null;

  let body: ReactNode = null;
  switch (s.type) {
    case 'sizes':
    case 'list': {
      const entries = toEntries(itemsOf(s.categoryIds)).filter((e) => (s.type === 'sizes' ? e.sizes : !e.sizes));
      body = (
        <>
          {titleField('Заголовок')}
          <CategoryPicker menu={menu} settings={settings} ids={s.categoryIds} onChange={(categoryIds) => onChange({ ...s, categoryIds })} />
          {s.type === 'list' ? (
            <fieldset className="field">
              <legend>Вигляд</legend>
              {(
                [
                  ['rows', 'Список в одну колонку'],
                  ['rows2', 'Список у дві колонки'],
                  ['chips', 'Одна ціна й назви плашками (чай)'],
                ] as const
              ).map(([v, l]) => (
                <label key={v} className={'opt' + (s.style === v ? ' is-on' : '')}>
                  <input type="radio" name="style" checked={s.style === v} onChange={() => onChange({ ...s, style: v })} />
                  <span>{l}</span>
                </label>
              ))}
            </fieldset>
          ) : (
            <div className="info">Розмір береться з назви товару в Poster: «Маленьке» → S, «Середнє» → M, «Велике» → L.</div>
          )}
          <div className="info">Нові товари з цих категорій зʼявляються в кінці. Зніміть позначку, щоб сховати рядок.</div>
          <RowList label="Рядки" entries={entries} order={s.order} hidden={s.hidden} onChange={(v) => onChange({ ...s, ...v })} />
        </>
      );
      break;
    }
    case 'season': {
      const opts: { v: SeasonChoice; name: string; note: string }[] = [
        { v: 'auto', name: 'За датами, як у застосунку', note: seasonCategory(menu, 'auto') ? `зараз: ${SEASON_TITLE[seasonOf(seasonCategory(menu, 'auto')!.name)!]}` : 'зараз жодного' },
        ...(['winter', 'autumn', 'summer'] as Season[]).map((x) => ({ v: x as SeasonChoice, name: SEASON_TITLE[x], note: seasonCategory(menu, x) ? 'завжди' : 'немає в меню' })),
      ];
      const missing = !season;
      body = (
        <>
          <fieldset className="field">
            <legend>Який сезон показувати (для всієї сторінки)</legend>
            {opts.map((o) => (
              <label key={o.v} className={'opt' + (page.season === o.v ? ' is-on' : '')}>
                <input type="radio" name="season" checked={page.season === o.v} onChange={() => onPage((p) => void (p.season = o.v))} />
                <span className="grow">{o.name}</span>
                <span className="muted small">{o.note}</span>
              </label>
            ))}
          </fieldset>
          <div className={missing ? 'note-warn' : 'info'}>
            {missing
              ? page.season === 'auto'
                ? 'Зараз жоден сезон не діє (весна), тому секція схована. Інші картки колонки займуть її місце.'
                : `Категорії «Сезонне ${SEASON_TITLE[page.season as Season]}» зараз немає в меню. Вона зʼявиться в її сезон або коли мобільний API віддаватиме сезони поза датами (маршрут /v1/tv/menu).`
              : `Показуємо «${season.name}». Розміри S / M / L збираються в таблицю, решта іде списком.`}
          </div>
          <div className="field">
            <label htmlFor="f-stitle">Заголовок (порожньо: назва сезону)</label>
            <input id="f-stitle" className="input" maxLength={60} value={s.title} placeholder={season ? SEASON_TITLE[seasonOf(season.name)!] : 'Зима'} onChange={(e) => onChange({ ...s, title: e.target.value })} />
          </div>
          {season ? <RowList label="Рядки" entries={toEntries(itemsOf([season.id]))} order={s.order} hidden={s.hidden} onChange={(v) => onChange({ ...s, ...v })} /> : null}
        </>
      );
      break;
    }
    case 'slides': {
      const catId = s.source.kind === 'category' ? s.source.categoryId : season?.id;
      const cats = menu.categories.filter((c) => !seasonOf(c.name)).sort((a, b) => a.sort - b.sort);
      body = (
        <>
          {titleField('Заголовок картки')}
          <div className="field">
            <label htmlFor="f-src">Джерело</label>
            <select
              id="f-src"
              className="input"
              value={s.source.kind === 'season' ? 'season' : String(s.source.categoryId)}
              onChange={(e) => onChange({ ...s, source: e.target.value === 'season' ? { kind: 'season' } : { kind: 'category', categoryId: Number(e.target.value) }, order: [], hidden: [] })}
            >
              <option value="season">Сезонне меню сторінки</option>
              {cats.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          {catId !== undefined ? <RowList label="Слайди по черзі" images entries={toEntries(itemsOf([catId]))} order={s.order} hidden={s.hidden} onChange={(v) => onChange({ ...s, ...v })} /> : <div className="note-warn">Зараз сезонного меню немає, картка схована.</div>}
          <div className="field">
            <label htmlFor="f-int">Зміна слайда: кожні {s.interval} с</label>
            <input id="f-int" type="range" min={3} max={15} value={s.interval} onChange={(e) => onChange({ ...s, interval: Number(e.target.value) })} />
          </div>
          <label className="check">
            <input type="checkbox" checked={s.logo} onChange={() => onChange({ ...s, logo: !s.logo })} />
            Логотип на картці
          </label>
          <label className="check">
            <input type="checkbox" checked={s.zoom} onChange={() => onChange({ ...s, zoom: !s.zoom })} />
            Повільне наближення фото
          </label>
        </>
      );
      break;
    }
    case 'video': {
      const list = (media?.videos ?? []).map((v) => ({ v, id: videoId(v.url) })).filter((x): x is { v: (typeof x)['v']; id: string } => !!x.id);
      const chosen = s.videos.map((id) => list.find((x) => x.id === id)).filter((x): x is (typeof list)[number] => !!x);
      const rest = list.filter((x) => !s.videos.includes(x.id));
      const swap = (i: number, j: number) => {
        const v = [...s.videos];
        [v[i], v[j]] = [v[j]!, v[i]!];
        onChange({ ...s, videos: v });
      };
      body = (
        <>
          {titleField('Підпис на картці')}
          <div className="info">Відео з папки, яку синхронізує застосунок. Нове відео в папці або надіслане боту зʼявиться тут саме. Відео вертикальні, тому картка висока.</div>
          <div className="field">
            <span className="bold">Відео по черзі ({chosen.length})</span>
            {[...chosen, ...rest].map(({ v, id }, i) => {
              const on = s.videos.includes(id);
              return (
                <div key={id} className="rowitem">
                  <input
                    type="checkbox"
                    checked={on}
                    aria-label={`Відео ${i + 1}`}
                    disabled={on && s.videos.length === 1}
                    onChange={() => onChange({ ...s, videos: on ? s.videos.filter((x) => x !== id) : [...s.videos, id] })}
                  />
                  {v.poster ? <img src={v.poster} alt="" className="thumb tall" /> : <span className="thumb tall play">▶</span>}
                  <span className={'grow' + (on ? '' : ' muted')}>
                    Відео {Math.round(v.duration)} с
                  </span>
                  <span className="muted small nowrap">
                    {v.width}×{v.height}
                  </span>
                  <button type="button" className="mv" aria-label="Раніше" disabled={!on || i === 0} onClick={() => swap(i, i - 1)}>
                    ↑
                  </button>
                  <button type="button" className="mv" aria-label="Пізніше" disabled={!on || i >= chosen.length - 1} onClick={() => swap(i, i + 1)}>
                    ↓
                  </button>
                </div>
              );
            })}
          </div>
          <label className="check">
            <input type="checkbox" checked disabled />
            Без звуку (завжди)
          </label>
          <label className="check">
            <input type="checkbox" checked={s.logo} onChange={() => onChange({ ...s, logo: !s.logo })} />
            Логотип на картці
          </label>
        </>
      );
      break;
    }
    case 'addons': {
      const drinks = menu.items.filter((i) => settings.shownCategories.includes(i.categoryId));
      const groups = additionGroups(drinks, s.groups, s.extrasCategoryId !== undefined ? itemsOf([s.extrasCategoryId]) : []);
      body = (
        <>
          {titleField('Заголовок')}
          <div className="info">Додатки беруться з груп опцій товарів у Poster. Доплата рахується від найдешевшого варіанта, що вже входить у ціну.</div>
          <fieldset className="field">
            <legend>Групи</legend>
            {(['bean', 'milk', 'syrup', 'extras'] as AddonKind[]).map((k) => {
              const on = s.groups.includes(k);
              return (
                <label key={k} className="check">
                  <input type="checkbox" checked={on} disabled={on && s.groups.length === 1} onChange={() => onChange({ ...s, groups: on ? s.groups.filter((x) => x !== k) : (['bean', 'milk', 'syrup', 'extras'] as AddonKind[]).filter((x) => x === k || s.groups.includes(x)) })} />
                  {ADDON_NAME[k]}
                </label>
              );
            })}
          </fieldset>
          {s.groups.includes('extras') ? (
            <div className="field">
              <label htmlFor="f-extras">Категорія «Додатки до напою»</label>
              <select id="f-extras" className="input" value={s.extrasCategoryId ?? ''} onChange={(e) => onChange({ ...s, extrasCategoryId: e.target.value ? Number(e.target.value) : undefined })}>
                <option value="">немає</option>
                {menu.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          {groups.map((g) => (
            <div key={g.kind} className="field">
              <span className="bold">{ADDON_NAME[g.kind]}</span>
              <div className="catpick">
                {g.choices.map((c) => {
                  const key = g.kind + ':' + c.key;
                  const on = !s.hidden.includes(key);
                  return (
                    <label key={key} className={'pill' + (on ? ' is-on' : '')}>
                      <input type="checkbox" checked={on} onChange={() => onChange({ ...s, hidden: on ? [...s.hidden, key] : s.hidden.filter((x) => x !== key) })} />
                      {c.name}
                    </label>
                  );
                })}
              </div>
            </div>
          ))}
        </>
      );
      break;
    }
    case 'banner':
      body = (
        <>
          {titleField('Текст')}
          <div className="field">
            <label htmlFor="f-btext">Другий рядок</label>
            <input id="f-btext" className="input" maxLength={120} value={s.text} onChange={(e) => onChange({ ...s, text: e.target.value })} />
          </div>
        </>
      );
      break;
    case 'note':
      body = (
        <>
          <div className="field">
            <label htmlFor="f-note">Текст</label>
            <textarea id="f-note" className="input area" maxLength={200} value={s.text} onChange={(e) => onChange({ ...s, text: e.target.value || ' ' })} />
          </div>
          <label className="check">
            <input type="checkbox" checked={s.logo} onChange={() => onChange({ ...s, logo: !s.logo })} />
            Логотип поруч
          </label>
        </>
      );
      break;
  }

  return (
    <>
      <div>
        <div className="muted small bold">{KIND[s.type]}</div>
        <div className="insp-title">{sectionTitle(s)}</div>
      </div>
      {body}
      <button type="button" className="btn-sm danger start" onClick={onDelete}>
        Видалити картку
      </button>
    </>
  );
}
