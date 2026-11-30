import type { ReactNode } from 'react';
import { BookOpen, Check, ChevronDown, ChevronLeft, Sliders, type LucideIcon } from 'lucide-react';
import './editor.css';

interface EditorStage {
  id: number;
  title: string;
  shortTitle?: string;
  icon: LucideIcon;
}

interface EditorChromeProps {
  title: string;
  onTitleChange: (title: string) => void;
  onTitleBlur: () => void;
  onBack: () => void;
  onOpenModels?: () => void;
  modelName: string;
  stages: EditorStage[];
  currentStage: number;
  isStageReady: (stage: number) => boolean;
  onStageChange: (stage: number) => void;
}

export function EditorChrome({ title, onTitleChange, onTitleBlur, onBack, onOpenModels, modelName, stages, currentStage, isStageReady, onStageChange }: EditorChromeProps) {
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
          </div>
          {onOpenModels && (
            <button type="button" className="editor-top-button editor-model-button" aria-label="Configure OpenRouter AI Models" onClick={onOpenModels}>
              <Sliders size={17} /> <span>{modelName}</span>
            </button>
          )}
        </div>
        <nav aria-label="Book workflow" className="editor-stages">
          {stages.map(({ id, title: label, shortTitle, icon: Icon }) => {
            const current = currentStage === id;
            const ready = isStageReady(id);
            const complete = currentStage > id || ready;
            return (
              <button type="button" key={id} aria-label={label} aria-current={current ? 'step' : undefined}
                disabled={!current && !complete} onClick={() => onStageChange(id)}>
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

export function EditorOptions({ title, summary, children }: { title: string; summary?: string; children: ReactNode }) {
  return (
    <details className="editor-options">
      <summary>
        <span>{title}</span>
        {summary && <span className="editor-options-value">{summary}</span>}
        <ChevronDown size={18} aria-hidden="true" />
      </summary>
      <div className="editor-options-body">{children}</div>
    </details>
  );
}
