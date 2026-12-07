import { useState, type ReactNode } from 'react';
import { Check, ChevronDown, ChevronLeft, Download, Ellipsis, Feather, Palette, Settings, Sliders, type LucideIcon } from 'lucide-react';
import { LibraryAction, LibraryDialog } from './LibraryChrome';
import { usePhoneLayout } from '../hooks/usePhoneLayout';
import './editor.css';

interface EditorStage {
  id: number;
  title: string;
  shortTitle?: string;
  icon: LucideIcon;
}

interface EditorChromeProps {
  title: string;
  kind?: 'manuscript' | 'picture';
  onTitleChange?: (title: string) => void;
  onTitleBlur?: () => void;
  onBack: () => void;
  onOpenModels?: () => void;
  onOpenBookSettings?: () => void;
  onOpenExport?: () => void;
  modelName: string;
  stages: EditorStage[];
  currentStage: number;
  isStageReady: (stage: number) => boolean;
  isStageComplete?: (stage: number) => boolean;
  onStageChange: (stage: number) => void;
}

export function EditorChrome({ title, kind = 'manuscript', onTitleChange, onTitleBlur, onBack, onOpenModels, onOpenBookSettings, onOpenExport, modelName, stages, currentStage, isStageReady, isStageComplete, onStageChange }: EditorChromeProps) {
  const isPicture = kind === 'picture';
  const phone = usePhoneLayout();
  const [showOptions, setShowOptions] = useState(false);
  const [showExportSheet, setShowExportSheet] = useState(false);

  return (
    <>
      <a href="#editor-content" className="lore-skip-link">Skip to editor content</a>
      <header className={`editor-chrome print:hidden no-print${isPicture ? ' picture-chrome' : ''}`}>
        <div className="editor-chrome-inner">
          <div className="editor-titlebar">
            {!phone && (
              <button type="button" className="editor-top-button" aria-label="Back to Library" onClick={onBack}>
                <ChevronLeft size={21} aria-hidden="true" />
              </button>
            )}
            <div className="editor-title-field">
              {isPicture ? (
                <span className="picture-book-title" title={title}>{title}</span>
              ) : (
                <input aria-label="Book title" value={title} onChange={(event) => onTitleChange?.(event.target.value)} onBlur={onTitleBlur} />
              )}
              <span className={`editor-format-chip${isPicture ? ' is-picture' : ''}`}>
                {isPicture ? <Palette size={13} aria-hidden="true" /> : <Feather size={13} aria-hidden="true" />}
                {isPicture ? 'Picture book' : 'Manuscript'}
              </span>
            </div>
            {!phone && (
              <>
                {onOpenExport && (
                  <button type="button" className="picture-header-export" onClick={onOpenExport} aria-haspopup="dialog">
                    <Download size={16} aria-hidden="true" /> Export
                  </button>
                )}
                {isPicture && (
                  <button type="button" className="editor-top-button" aria-label="Book options" aria-haspopup="dialog" onClick={() => setShowOptions(true)}>
                    <Ellipsis size={21} aria-hidden="true" />
                  </button>
                )}
                {!isPicture && onOpenModels && (
                  <button type="button" className="editor-top-button" aria-label="AI model settings" aria-haspopup="dialog" title={`AI model settings · ${modelName}`} onClick={onOpenModels}>
                    <Settings size={19} aria-hidden="true" />
                  </button>
                )}
              </>
            )}
            {phone && (
              <div className="editor-mobile-actions" style={{ display: 'flex', gap: '8px' }}>
                {onOpenExport && (
                  <button type="button" className="editor-top-button" aria-label="Export" onClick={() => setShowExportSheet(true)}>
                    <Download size={21} aria-hidden="true" />
                  </button>
                )}
                {isPicture && (
                  <button type="button" className="editor-top-button" aria-label="Book options" aria-haspopup="dialog" onClick={() => setShowOptions(true)}>
                    <Ellipsis size={21} aria-hidden="true" />
                  </button>
                )}
                {onOpenModels && !isPicture && (
                  <button type="button" className="editor-top-button" aria-label="AI model settings" aria-haspopup="dialog" title={`AI model settings · ${modelName}`} onClick={onOpenModels}>
                    <Settings size={19} aria-hidden="true" />
                  </button>
                )}
              </div>
            )}
          </div>
          {!phone && (
            <nav aria-label="Book workflow" className="editor-stages">
              {stages.map(({ id, title: label, shortTitle, icon: Icon }) => {
                const current = currentStage === id;
                const available = id <= currentStage || isStageReady(id);
                const complete = isStageComplete ? isStageComplete(id) : id < currentStage;
                return (
                  <button type="button" key={id} aria-label={label} aria-current={current ? 'step' : undefined}
                    aria-description={complete ? 'Completed' : undefined}
                    disabled={!available} onClick={() => onStageChange(id)}>
                    {complete && !current ? <Check size={15} aria-hidden="true" /> : <Icon size={16} aria-hidden="true" />}
                    <span className={shortTitle ? 'editor-stage-full' : undefined}>{label}</span>
                    {shortTitle && <span className="editor-stage-short" aria-hidden="true">{shortTitle}</span>}
                  </button>
                );
              })}
            </nav>
          )}
        </div>
        {isPicture && showOptions && (
          <LibraryDialog title="Book options" onClose={() => setShowOptions(false)}>
            {(dismiss) => (
              <div className="library-action-list">
                {onOpenBookSettings && <LibraryAction icon={<Settings size={19} />} onClick={() => dismiss(onOpenBookSettings)}>Book settings</LibraryAction>}
                {onOpenModels && <LibraryAction icon={<Sliders size={19} />} description={modelName} onClick={() => dismiss(onOpenModels)}>AI models</LibraryAction>}
              </div>
            )}
          </LibraryDialog>
        )}
      </header>

      {phone && (
        <div className="editor-mobile-chrome-bottom">
          <button type="button" className="editor-mobile-back" aria-label="Back to Library" onClick={onBack}>
            <ChevronLeft size={21} aria-hidden="true" />
          </button>
          <nav aria-label="Book workflow" className="editor-stages editor-stages-mobile">
            {stages.map(({ id, title: label, shortTitle, icon: Icon }) => {
              const current = currentStage === id;
              const available = id <= currentStage || isStageReady(id);
              const complete = isStageComplete ? isStageComplete(id) : id < currentStage;
              return (
                <button type="button" key={id} aria-label={label} aria-current={current ? 'step' : undefined}
                  aria-description={complete ? 'Completed' : undefined}
                  disabled={!available} onClick={() => onStageChange(id)}>
                  {complete && !current ? <Check size={15} aria-hidden="true" /> : <Icon size={16} aria-hidden="true" />}
                  <span className={shortTitle ? 'editor-stage-full' : undefined}>{label}</span>
                  {shortTitle && <span className="editor-stage-short" aria-hidden="true">{shortTitle}</span>}
                </button>
              );
            })}
          </nav>
          <div className="editor-mobile-actions-right">
            {onOpenExport && (
              <button type="button" className="editor-top-button" aria-label="Export" onClick={() => setShowExportSheet(true)}>
                <Download size={21} aria-hidden="true" />
              </button>
            )}
            {isPicture && (
              <button type="button" className="editor-top-button" aria-label="Book options" aria-haspopup="dialog" onClick={() => setShowOptions(true)}>
                <Ellipsis size={21} aria-hidden="true" />
              </button>
            )}
            {!isPicture && onOpenModels && (
              <button type="button" className="editor-top-button" aria-label="AI model settings" aria-haspopup="dialog" title={`AI model settings · ${modelName}`} onClick={onOpenModels}>
                <Settings size={19} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}

      {phone && showExportSheet && onOpenExport && (
        <LibraryDialog title="Export" onClose={() => setShowExportSheet(false)}>
          {(dismiss) => (
            <div className="library-action-list">
              <LibraryAction icon={<Download size={19} />} onClick={() => dismiss(onOpenExport)}>
                Export book
              </LibraryAction>
            </div>
          )}
        </LibraryDialog>
      )}
    </>
  );
}

export function EditorOptions({ title, summary, group, children }: { title: string; summary?: string; group?: string; children: ReactNode }) {
  return (
    <details className="editor-options" name={group}>
      <summary>
        <span>{title}</span>
        {summary && <span className="editor-options-value">{summary}</span>}
        <ChevronDown size={18} aria-hidden="true" />
      </summary>
      <div className="editor-options-body">{children}</div>
    </details>
  );
}
