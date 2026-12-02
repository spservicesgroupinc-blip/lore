import { useId, type ReactNode } from 'react';
import { Archive, BookOpen, Feather, Plus, Settings, Sparkles, Users, X } from 'lucide-react';
import { useModalDialog } from '../hooks/useModalDialog';
import './library.css';

export type LibrarySection = 'library' | 'characters' | 'exports';

interface NavigationProps {
  section: LibrarySection;
  onSelect: (section: LibrarySection) => void;
  onCreate: () => void;
  onTools: () => void;
  onPlan?: () => void;
}

const destinations = [
  { id: 'library', label: 'Library', icon: BookOpen },
  { id: 'characters', label: 'Characters', icon: Users },
  { id: 'create', label: 'New book', icon: Plus },
  { id: 'exports', label: 'Exports', icon: Archive },
  { id: 'settings', label: 'Settings', icon: Settings },
] as const;

export function LibraryChrome({ section, onSelect, onCreate, onTools, onPlan }: NavigationProps) {
  return (
    <header className="library-navigation">
      <div className="library-topbar">
        <button type="button" className="library-brand" onClick={() => onSelect('library')} aria-label="Lore library">
          <span className="library-brand-mark"><Feather size={18} aria-hidden="true" /></span>
          Lore
        </button>
        <nav aria-label="Primary navigation" className="library-nav">
          {destinations.map(({ id, label, icon: Icon }) => {
            const opensDialog = id === 'create' || id === 'settings';
            const activate = id === 'create' ? onCreate : id === 'settings' ? onTools : () => onSelect(id);
            return (
              <button type="button" key={id} onClick={activate} aria-haspopup={opensDialog ? 'dialog' : undefined}
                aria-current={section === id ? 'page' : undefined} className={`library-nav-item library-nav-${id}`}>
                <Icon size={20} strokeWidth={1.8} aria-hidden="true" /><span>{label}</span>
              </button>
            );
          })}
        </nav>
        <div className="library-header-actions">
          <button type="button" className="lore-icon-button library-header-create" onClick={onCreate} aria-label="Quick create" aria-haspopup="dialog"><Plus size={20} /></button>
          {onPlan && (
            <button type="button" className="library-plan-button" onClick={onPlan} aria-haspopup="dialog">
              <Sparkles size={18} aria-hidden="true" /><span>Plan with Lore</span>
            </button>
          )}
          <button type="button" className="lore-icon-button library-header-settings" onClick={onTools} aria-label="Account and settings" aria-haspopup="dialog"><Settings size={19} /></button>
        </div>
      </div>
    </header>
  );
}

interface DialogProps {
  children: ReactNode;
  title: string;
  onClose: () => void;
  wide?: boolean;
}

export function LibraryDialog({ children, title, onClose, wide = false }: DialogProps) {
  const ref = useModalDialog();
  const titleId = useId();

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
      <span className="library-action-icon" aria-hidden="true">{icon}</span>
      <span><strong>{children}</strong>{description && <small>{description}</small>}</span>
    </button>
  );
}
