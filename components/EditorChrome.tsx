import type { ReactNode } from 'react';
import { BookOpen, Check, ChevronDown, ChevronLeft, Feather, Palette, Sliders, type LucideIcon } from 'lucide-react';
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
  onTitleChange: (title: string) => void;
  onTitleBlur: () => void;
  onBack: () => void;
  onOpenModels?: () => void;
  modelName: string;
  stages: EditorStage[];
  currentStage: number;
  isStageReady: (stage: number) => boolean;
  isStageComplete?: (stage: number) => boolean;
  onStageChange: (stage: number) => void;
}

export function EditorChrome({ title, kind = 'manuscript', onTitleChange, onTitleBlur, onBack, onOpenModels, modelName, stages, currentStage, isStageReady, isStageComplete, onStageChange }: EditorChromeProps) {
  const isPicture = kind === 'picture';
  return (
    <header className="editor-chrome print:hidden no-print">
      <div className="editor-chrome-inner">
        <div className="editor-titlebar">
          <button type="button" className="editor-top-button" aria-label="Back to Library" onClick={onBack}>
            <ChevronLeft size={20} /> <span className="editor-back-label">Library</span>
          </button>
          <div className="editor-title-field">
            <BookOpen size={17} className="editor-title-icon" aria-hidden="true" />
            <input aria-label="Book title" value={title} onChange={(event) => onTitleChange(event.target.value)} onBlur={onTitleBlur} />
            <span className={`editor-format-chip${isPicture ? ' is-picture' : ''}`}>
              {isPicture ? <Palette size={13} aria-hidden="true" /> : <Feather size={13} aria-hidden="true" />}
              {isPicture ? 'Picture book' : 'Manuscript'}
            </span>
          </div>
          {onOpenModels && (
            <button type="button" className="editor-top-button editor-model-button" aria-label="AI model settings" onClick={onOpenModels}>
              <Sliders size={17} /> <span>{modelName}</span>
            </button>
          )}
        </div>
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
      </div>
    </header>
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
