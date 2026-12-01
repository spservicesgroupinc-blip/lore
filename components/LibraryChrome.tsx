import { Fragment, useEffect, useId, useRef, type ReactNode } from 'react';
import { Archive, BookOpen, Feather, Plus, Settings2, TrendingUp, Users, X } from 'lucide-react';

export type LibrarySection = 'library' | 'characters' | 'exports';

interface NavigationProps {
  section: LibrarySection;
  onSelect: (section: LibrarySection) => void;
  onCreate: () => void;
  onTools: () => void;
  onResearch: () => void;
  userName?: string;
}

const destinations = [
  { id: 'library', label: 'Library', icon: BookOpen },
  { id: 'characters', label: 'Characters', icon: Users },
  { id: 'exports', label: 'Exports', icon: Archive },
] as const;

export function LibraryChrome({ section, onSelect, onCreate, onTools, onResearch, userName }: NavigationProps) {
  return (
    <div className="library-navigation">
      <header className="library-rail">
        <button type="button" className="library-brand" onClick={() => onSelect('library')} aria-label="Lore library">
          <span className="library-brand-mark"><Feather size={18} /></span>
          <span>Lore</span>
        </button>
        <button type="button" className="library-compact-tools" onClick={onTools} aria-label="Open account and settings">
          <Settings2 size={20} />
        </button>
        <button type="button" className="library-rail-create" onClick={onCreate}>
          <Plus size={18} /> New project
        </button>
      </header>
      <nav aria-label="Primary navigation" className="library-nav">
        {destinations.map(({ id, label, icon: Icon }) => (
          <Fragment key={id}>
            <button type="button" onClick={() => onSelect(id)} aria-current={section === id ? 'page' : undefined} className={`library-nav-item library-nav-${id}`}>
              <Icon size={19} strokeWidth={1.8} /> <span>{label}</span>
            </button>
            {id === 'characters' && (
              <button type="button" className="library-nav-create" onClick={onCreate} aria-label="Create new project">
                <span><Plus size={22} /></span><small>New</small>
              </button>
            )}
          </Fragment>
        ))}
        <button type="button" className="library-nav-tools library-nav-item" onClick={onTools}>
          <Settings2 size={19} strokeWidth={1.8} /> <span>Settings</span>
        </button>
      </nav>
      <button type="button" className="library-rail-research" onClick={onResearch}>
        <TrendingUp size={18} /> Market research
      </button>
      <button type="button" className="library-account" onClick={onTools}>
        <span className="library-account-avatar" aria-hidden="true">{userName?.trim().charAt(0).toUpperCase() || 'L'}</span>
        <span className="library-account-copy"><strong>{userName || 'Lore'}</strong><small>Account &amp; settings</small></span>
        <Settings2 size={17} />
      </button>
    </div>
  );
}

interface DialogProps {
  children: ReactNode;
  title: string;
  onClose: () => void;
  wide?: boolean;
}

export function LibraryDialog({ children, title, onClose, wide = false }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      className={`library-dialog${wide ? ' library-dialog-wide' : ''}`}
      aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="library-dialog-content">
        <div className="library-dialog-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="lore-icon-button" onClick={onClose} aria-label="Close dialog"><X size={21} /></button>
        </div>
        {children}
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
      <span className="library-action-icon">{icon}</span>
      <span><strong>{children}</strong>{description && <small>{description}</small>}</span>
    </button>
  );
}
