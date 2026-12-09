/** A modal dialog with a title, content and two buttons. Escape or a click outside closes it. */
import { useEffect, useId, type ReactNode } from 'react';

export function Dialog({
  title,
  children,
  okLabel,
  onOk,
  onClose,
  danger,
  busy,
  error,
}: {
  title: string;
  children?: ReactNode;
  okLabel: string;
  onOk: () => void;
  onClose: () => void;
  danger?: boolean;
  busy?: boolean;
  error?: string;
}) {
  const id = useId();
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby={id} className="dialog">
        <h2 id={id}>{title}</h2>
        {children}
        {error ? (
          <div className="error-text" role="alert">
            {error}
          </div>
        ) : null}
        <div className="row gap10 end">
          <button type="button" className="btn" onClick={onClose}>
            Скасувати
          </button>
          <button type="button" className={danger ? 'btn-danger' : 'btn-primary'} onClick={onOk} disabled={busy} autoFocus={danger ? undefined : true}>
            {okLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
