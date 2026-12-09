/**
 * Draws one resolved page on a 1920x1080 stage. The TV display and the admin preview both use it.
 * `active` is false while the page waits behind another one (page rotation): videos pause then.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { addonRows, sentence } from '../additions';
import type { Entry } from '../entries';
import { addonPrice, boardPrice } from '../format';
import type { ResolvedPage, ResolvedSection } from '../resolve';
import './board.css';

const LOGO = '/logo.png';
const SIZE_NAME = { S: 'маленька', M: 'середня', L: 'велика' } as const;
const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export interface BoardProps {
  page: ResolvedPage;
  active?: boolean;
  /** Price keys `<entry key>:<size or "">` that changed since the last version; they glow. */
  changed?: ReadonlySet<string>;
}

export function Board({ page, active = true, changed }: BoardProps) {
  const root = useRef<HTMLDivElement>(null);
  // Sections rise in one after another when the page appears.
  useEffect(() => {
    const el = root.current;
    if (!active || !el?.animate || reducedMotion()) return;
    const anims = [...el.querySelectorAll<HTMLElement>('[data-rise]')].map((x, i) =>
      x.animate([{ opacity: 0, transform: 'translateY(18px)' }, { opacity: 1, transform: 'none' }], { duration: 700, delay: i * 50, easing: 'cubic-bezier(.2,.7,.2,1)', fill: 'backwards' }),
    );
    return () => anims.forEach((a) => a.cancel());
  }, [active, page]);

  const style: CSSProperties = { gridTemplateColumns: page.columns.map((c) => (c.px ? `${c.px}px` : `minmax(0, ${c.width}fr)`)).join(' ') };
  return (
    <div className="bv" ref={root} style={style}>
      {page.columns.map((c, i) => (
        <section className="bv-col" key={i}>
          {c.title ? (
            <h2 className="bv-coltitle" data-rise>
              {c.title}
            </h2>
          ) : null}
          {c.sections.map((s) => (
            <SectionView key={s.id} s={s} active={active} changed={changed} />
          ))}
        </section>
      ))}
    </div>
  );
}

function SectionView({ s, active, changed }: { s: ResolvedSection; active: boolean; changed?: ReadonlySet<string> }) {
  switch (s.type) {
    case 'sizes':
      return <SizeTable title={<h1 className="bv-h1">{s.title}</h1>} heads={s.heads} rows={s.rows} colW={108} changed={changed} />;
    case 'season':
      return (
        <div className="bv-col" style={{ gap: 22 }}>
          {s.sized.length ? (
            <SizeTable
              title={
                <div style={{ display: 'flex', alignItems: 'flex-end', gap: 18, minWidth: 0 }}>
                  <h1 className="bv-h1 bv-h1-season">
                    {s.title}
                  </h1>
                  <span className="bv-season-chip">сезонне</span>
                </div>
              }
              heads={s.heads}
              rows={s.sized}
              colW={96}
              changed={changed}
            />
          ) : (
            <h1 className="bv-h1 bv-h1-season" data-rise>
              {s.title}
            </h1>
          )}
          {s.rows.length ? <Rows rows={s.rows} changed={changed} /> : null}
        </div>
      );
    case 'list':
      if (s.style === 'chips') return <Chips title={s.title} rows={s.rows} changed={changed} />;
      return (
        <div>
          {s.title ? (
            <h2 className="bv-h2" data-rise>
              {s.title}
            </h2>
          ) : null}
          <Rows rows={s.rows} two={s.style === 'rows2'} changed={changed} />
        </div>
      );
    case 'addons':
      return (
        <section className="bv-addons" data-rise>
          <h2 className="bv-h2">{s.title}</h2>
          {s.groups.map((g) => {
            const r = addonRows(g);
            return (
              <div key={g.kind} style={{ display: 'flex', flexDirection: 'column' }}>
                <div className="bv-group-title">{r.title}</div>
                {r.rows.map((x) => {
                  const p = addonPrice(x.min, x.max);
                  return (
                    <div className="bv-addon" key={x.name}>
                      <span>{x.name}</span>
                      <b className={'bv-num' + (x.max <= 0 ? ' is-free' : '')}>{p}</b>
                    </div>
                  );
                })}
                {r.note ? <div className="bv-group-note">{r.note}</div> : null}
              </div>
            );
          })}
        </section>
      );
    case 'slides':
      return <Slides title={s.title} items={s.items} interval={s.interval} logo={s.logo} zoom={s.zoom} />;
    case 'video':
      return <VideoCard title={s.title} urls={s.videos.map((v) => v.url)} posters={s.videos.map((v) => v.poster ?? undefined)} logo={s.logo} active={active} />;
    case 'banner':
      return (
        <div className="bv-banner" data-rise>
          <b>{s.title}</b>
          {s.text ? <span>{s.text}</span> : null}
        </div>
      );
    case 'note':
      return (
        <div className="bv-note">
          {s.logo ? <img src={LOGO} alt="Barvysta" /> : null}
          <div>{s.text}</div>
        </div>
      );
  }
}

const Price = ({ k, v, changed }: { k: string; v: number; changed?: ReadonlySet<string> }) => <span className={changed?.has(k) ? 'is-changed' : undefined}>{boardPrice(v)}</span>;

function SizeTable({ title, heads, rows, colW, changed }: { title: ReactNode; heads: ('S' | 'M' | 'L')[]; rows: Entry[]; colW: number; changed?: ReadonlySet<string> }) {
  const cols = { gridTemplateColumns: `minmax(0, 1fr) repeat(${heads.length}, ${colW}px)` };
  return (
    <div className="bv-sizes">
      <div className="bv-sizes-head" style={cols} data-rise>
        <div className="bv-sizes-title">{title}</div>
        {heads.map((h, i) => (
          // Explicit columns: in a narrow table the title takes a row of its own, and the sizes stay above their prices.
          <div className="bv-size" key={h} style={{ gridColumn: i + 2 }}>
            <b>{h}</b>
            <span>{SIZE_NAME[h]}</span>
          </div>
        ))}
      </div>
      {rows.map((r) => (
        <div className="bv-sizes-row" style={cols} key={r.key} data-rise>
          <div className="bv-name">{sentence(r.name)}</div>
          {heads.map((h) => {
            const v = r.sizes?.[h];
            return (
              <div className={'bv-cell bv-num' + (v === undefined ? ' is-empty' : '')} key={h}>
                {v === undefined ? '·' : <Price k={`${r.key}:${h}`} v={v} changed={changed} />}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function Rows({ rows, two, changed }: { rows: Entry[]; two?: boolean; changed?: ReadonlySet<string> }) {
  return (
    <div className={two ? 'bv-rows2' : undefined}>
      {rows.map((r) => (
        <div className="bv-row" key={r.key} data-rise>
          <span className="bv-name">{sentence(r.name)}</span>
          <span className="bv-price bv-num">{r.price !== null ? <Price k={`${r.key}:`} v={r.price} changed={changed} /> : null}</span>
        </div>
      ))}
    </div>
  );
}

/** Teas: the most common price in the header, the names as chips, other prices as rows below. */
function Chips({ title, rows, changed }: { title: string; rows: Entry[]; changed?: ReadonlySet<string> }) {
  const counts = new Map<number, number>();
  for (const r of rows) if (r.price !== null) counts.set(r.price, (counts.get(r.price) ?? 0) + 1);
  const common = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const main = rows.filter((r) => r.price === common);
  const other = rows.filter((r) => r.price !== common);
  // «Чай обліпиха», «Чай малина-ожина» → «Обліпиха», «Малина-ожина» when most names start with the same word.
  const first = (n: string) => n.trim().split(/\s+/)[0]!.toLocaleLowerCase('uk');
  const head = main.length > 1 && main.filter((r) => first(r.name) === first(main[0]!.name)).length * 2 >= main.length ? first(main[0]!.name) : null;
  const short = (n: string) => {
    const s = head && first(n) === head ? n.trim().slice(head.length).trim() : n;
    return sentence(s.charAt(0).toLocaleUpperCase('uk') + s.slice(1));
  };
  return (
    <div className="bv-card" data-rise>
      <div className="bv-card-head">
        <span>{title}</span>
        {common !== null ? (
          <span className="bv-pill bv-num">
            <Price k={`${main[0]!.key}:`} v={common} changed={changed} />
          </span>
        ) : null}
      </div>
      <div className="bv-chips">
        {main.map((r) => (
          <span key={r.key}>{short(r.name)}</span>
        ))}
      </div>
      {other.map((r) => (
        <div className="bv-extra" key={r.key}>
          <span>{sentence(r.name)}</span>
          <b className="bv-num">{r.price !== null ? <Price k={`${r.key}:`} v={r.price} changed={changed} /> : null}</b>
        </div>
      ))}
    </div>
  );
}

function useTicker(count: number, seconds: number): number {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (count < 2) return;
    const t = setInterval(() => setI((x) => x + 1), Math.max(3, seconds) * 1000);
    return () => clearInterval(t);
  }, [count, seconds]);
  return count ? i % count : 0;
}

function Slides({ title, items, interval, logo, zoom }: { title: string; items: Entry[]; interval: number; logo: boolean; zoom: boolean }) {
  const cur = useTicker(items.length, interval);
  return (
    <div className={'bv-slides' + (zoom && !reducedMotion() ? ' is-zoom' : '')} data-rise>
      <div className="bv-photo">
        {items.map((s, j) => (s.image ? <img key={s.key} src={s.image} alt={s.name} className={j === cur ? 'is-on' : undefined} /> : null))}
      </div>
      {title ? <div className="bv-chip">{title}</div> : null}
      {logo ? <img className="bv-logo" src={LOGO} alt="Barvysta" /> : null}
      <div className="bv-texts">
        {items.map((s, j) => (
          <div key={s.key} className={'bv-text' + (j === cur ? ' is-on' : '')}>
            <div className="bv-name">{sentence(s.name)}</div>
            <div className="bv-prices bv-num">
              {s.sizes ? (
                (['S', 'M', 'L'] as const)
                  .filter((h) => s.sizes![h] !== undefined)
                  .map((h) => (
                    <div key={h}>
                      <span>{h}</span>
                      <b>{boardPrice(s.sizes![h]!)}</b>
                    </div>
                  ))
              ) : s.price !== null ? (
                <div>
                  <b>{boardPrice(s.price)}</b>
                </div>
              ) : null}
            </div>
          </div>
        ))}
      </div>
      {items.length > 1 ? (
        <div className="bv-dots">
          {items.map((s, j) => (
            <i key={s.key} className={j === cur ? 'is-on' : undefined} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function VideoCard({ title, urls, posters, logo, active }: { title: string; urls: string[]; posters: (string | undefined)[]; logo: boolean; active: boolean }) {
  const [i, setI] = useState(0);
  const ref = useRef<HTMLVideoElement>(null);
  const cur = urls.length ? i % urls.length : 0;
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    v.muted = true;
    if (active) v.play().catch(() => undefined);
    else v.pause();
  }, [active, cur]);
  return (
    <div className="bv-video" data-rise>
      <video
        ref={ref}
        key={urls[cur]}
        src={urls[cur]}
        poster={posters[cur]}
        autoPlay={active}
        muted
        playsInline
        loop={urls.length === 1}
        onEnded={() => setI((x) => x + 1)}
        // A broken file must not stop the card: go to the next one.
        onError={() => urls.length > 1 && setI((x) => x + 1)}
      />
      {title ? <div className="bv-chip">{title}</div> : null}
      {urls.length > 1 ? (
        <div className="bv-video-dots">
          {urls.map((u, j) => (
            <i key={u} className={j === cur ? 'is-on' : undefined} />
          ))}
        </div>
      ) : null}
      {logo ? <img className="bv-logo" src={LOGO} alt="Barvysta" /> : null}
    </div>
  );
}
