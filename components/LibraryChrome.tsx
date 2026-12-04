import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Archive, BookOpen, Feather, Plus, Settings, Sparkles, Users, X } from 'lucide-react';
import { useModalDialog } from '../hooks/useModalDialog';
import './library.css';

type LibrarySection = 'library' | 'characters' | 'exports';

export function LibraryHeader({ onPlan }: { onPlan?: () => void }) {
  return (
    <header className="library-navigation">
      <div className="library-topbar">
        <span className="library-brand">
          <span className="library-brand-mark"><Feather size={17} aria-hidden="true" /></span>
          Lore
        </span>
        {onPlan && <button type="button" className="library-text-button library-plan-desktop" onClick={onPlan} aria-haspopup="dialog"><Sparkles size={16} aria-hidden="true" /> Plan</button>}
      </div>
    </header>
  );
}

export function LibraryNavigation({ section, onSelect, onCreate, onSettings }: {
  section: LibrarySection;
  onSelect: (section: LibrarySection) => void;
  onCreate: () => void;
  onSettings: () => void;
}) {
  return (
    <nav className="library-nav" aria-label="Workspace">
      <button type="button" aria-current={section === 'library' ? 'page' : undefined} onClick={() => onSelect('library')}><BookOpen size={19} aria-hidden="true" /> Library</button>
      <button type="button" aria-current={section === 'characters' ? 'page' : undefined} onClick={() => onSelect('characters')}><Users size={19} aria-hidden="true" /> Characters</button>
      <button type="button" className="library-new" aria-haspopup="dialog" onClick={onCreate}><Plus size={19} aria-hidden="true" /> New</button>
      <button type="button" aria-current={section === 'exports' ? 'page' : undefined} onClick={() => onSelect('exports')}><Archive size={19} aria-hidden="true" /> Exports</button>
      <button type="button" aria-haspopup="dialog" onClick={(event) => {
        event.currentTarget.focus({ preventScroll: true });
        onSettings();
      }}><Settings size={19} aria-hidden="true" /> Settings</button>
    </nav>
  );
}

type DismissDialog = (afterClose?: () => void) => void;

interface DialogProps {
  children: ReactNode | ((dismiss: DismissDialog) => ReactNode);
  title: string;
  onClose: () => void;
  descriptionId?: string;
  wide?: boolean;
}

const dialogExitFallbackMs = 240;

export function LibraryDialog({ children, title, onClose, descriptionId, wide = false }: DialogProps) {
  const ref = useModalDialog();
  const titleId = useId();
  const [entered, setEntered] = useState(false);
  const [closing, setClosing] = useState(false);
  const pendingClose = useRef<{ timer: number; afterClose?: () => void } | null>(null);

  useEffect(() => {
    let enterFrame = 0;
    const initialFrame = requestAnimationFrame(() => {
      enterFrame = requestAnimationFrame(() => setEntered(true));
    });
    return () => {
      cancelAnimationFrame(initialFrame);
      cancelAnimationFrame(enterFrame);
      if (pendingClose.current) window.clearTimeout(pendingClose.current.timer);
    };
  }, []);

  const finishClose = () => {
    const pending = pendingClose.current;
    if (!pending) return;
    pendingClose.current = null;
    window.clearTimeout(pending.timer);
    onClose();
    pending.afterClose?.();
  };

  const dismiss: DismissDialog = (afterClose) => {
    if (pendingClose.current) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      onClose();
      afterClose?.();
      return;
    }
    pendingClose.current = { timer: window.setTimeout(finishClose, dialogExitFallbackMs), afterClose };
    setClosing(true);
  };

  return (
    <dialog
      ref={ref}
      className={`library-dialog${wide ? ' library-dialog-wide' : ''}`}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      data-entered={entered || undefined}
      data-closing={closing || undefined}
      onTransitionEnd={(event) => {
        if (event.target === event.currentTarget && event.propertyName === 'transform') finishClose();
      }}
      onClickCapture={(event) => {
        if (!closing) return;
        event.preventDefault();
        event.stopPropagation();
      }}
      onCancel={(event) => { event.preventDefault(); dismiss(); }}
      onClick={(event) => { if (event.target === event.currentTarget) dismiss(); }}
    >
      <div className="library-dialog-content">
        <div className="library-dialog-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="lore-icon-button" onClick={() => dismiss()} aria-label="Close dialog"><X size={21} /></button>
        </div>
        {typeof children === 'function' ? children(dismiss) : children}
      </div>
    </dialog>
  );
}

export function LibraryAction({ icon, children, description, onClick, disabled, danger }: {
  icon: ReactNode;
  children: ReactNode;
  description?: string;
  onClick: React.MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <button type="button" className={`library-action${danger ? ' library-action-danger' : ''}`} onClick={onClick} disabled={disabled}>
      <span className="library-action-icon" aria-hidden="true">{icon}</span>
      <span><strong>{children}</strong>{description && <small>{description}</small>}</span>
    </button>
  );
}
