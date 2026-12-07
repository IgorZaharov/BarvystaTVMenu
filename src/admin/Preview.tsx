/** A page drawn with the TV renderer, scaled down. Used by the editor and the TV cards. */
import { useMemo } from 'react';
import type { MediaList, Menu } from '../board/menu';
import { resolvePage } from '../board/resolve';
import { Page, type BoardSettings } from '../board/types';
import { Board } from '../board/view/Board';

export function Preview({ page, menu, settings, media, width, active = true }: { page: Page | null; menu: Menu | null; settings: BoardSettings | null; media: MediaList | null; width: number; active?: boolean }) {
  const scale = width / 1920;
  const resolved = useMemo(() => {
    if (!page || !menu || !settings) return null;
    const p = Page.safeParse(page);
    return p.success ? resolvePage({ page: p.data, menu, settings, media }) : null;
  }, [page, menu, settings, media]);
  return (
    <div className="pv" style={{ width, height: Math.round(1080 * scale) }}>
      {resolved ? (
        <div className="pv-stage" style={{ transform: `scale(${scale})` }}>
          <Board page={resolved} active={active} />
        </div>
      ) : (
        <div className="pv-empty">{!page ? 'Сторінку не вибрано' : !menu ? 'Завантажуємо меню…' : 'Сторінка має помилку'}</div>
      )}
    </div>
  );
}
