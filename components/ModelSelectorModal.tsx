import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Headphones, Image, Layers, Mic, PenTool, RotateCcw, Sparkles, X } from 'lucide-react';
import {
  DEFAULT_MODEL_PREFERENCES,
  MODEL_BUNDLES,
  MODEL_TASK_META,
  ModelPreferences,
  ModelPreferencesService,
  ModelTask,
  getPresetsForTask,
} from '../services/models';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import './model-settings.css';

interface ModelSelectorModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const TASKS = [
  { id: 'writing', label: 'Write', icon: PenTool },
  { id: 'editing', label: 'Edit', icon: Sparkles },
  { id: 'image', label: 'Art', icon: Image },
  { id: 'transcription', label: 'Voice', icon: Mic },
  { id: 'tts', label: 'Narrate', icon: Headphones },
] as const;

export const ModelSelectorModal: React.FC<ModelSelectorModalProps> = ({ isOpen, onClose }) => {
  const [prefs, setPrefs] = useState<ModelPreferences>(() => ModelPreferencesService.getPreferences());
  const [activeTask, setActiveTask] = useState<ModelTask>('writing');
  const [statusMessage, setStatusMessage] = useState('');
  const [unavailable, setUnavailable] = useState<Set<string>>(new Set());
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useBodyScrollLock(isOpen);

  useEffect(() => ModelPreferencesService.subscribe(setPrefs), []);

  useEffect(() => {
    if (!isOpen) return;
    const controller = new AbortController();
    void fetch('/api/ai/models', { signal: controller.signal, cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) return;
        const data = await response.json() as { unavailable?: Array<{ task: string; id: string }> };
        if (Array.isArray(data.unavailable) && !controller.signal.aborted) {
          setUnavailable(new Set(data.unavailable.map(({ task, id }) => `${task}:${id}`)));
        }
      })
      .catch(() => { /* Saved presets remain usable while the catalog is unreachable. */ });
    return () => controller.abort();
  }, [isOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isOpen && !dialog.open) {
      dialog.showModal();
      closeButtonRef.current?.focus();
    } else if (!isOpen && dialog.open) {
      dialog.close();
    }
  }, [isOpen]);

  const activeBundle = MODEL_BUNDLES.find((bundle) => TASKS.every(({ id }) => prefs[id] === bundle.models[id]));
  const taskMeta = MODEL_TASK_META[activeTask];
  const requiresFallback = unavailable.has(`${activeTask}:${prefs[activeTask]}`);

  const selectTask = (task: ModelTask) => {
    setActiveTask(task);
    contentRef.current?.scrollTo(0, 0);
  };

  const resetDefaults = () => {
    ModelPreferencesService.savePreferences(DEFAULT_MODEL_PREFERENCES);
    setStatusMessage('Recommended defaults restored.');
  };

  return (
    <dialog
      ref={dialogRef}
      className="lore-model-dialog"
      aria-labelledby="lore-model-title"
      aria-describedby="lore-model-description"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <header className="lore-model-header">
        <div>
          <h2 id="lore-model-title">AI models</h2>
          <p id="lore-model-description">OpenRouter models for each stage of your book.</p>
        </div>
        <button ref={closeButtonRef} type="button" className="lore-model-close" aria-label="Close AI models" onClick={onClose}>
          <X size={21} aria-hidden="true" />
        </button>
      </header>

      <div className="lore-model-layout">
        <div className="lore-model-tasks" role="group" aria-label="Book workflow stage">
          {TASKS.map(({ id, icon: Icon, label }) => {
            const selectedPreset = getPresetsForTask(id).find((preset) => preset.id === prefs[id]);
            return (
              <button key={id} type="button" aria-pressed={activeTask === id} aria-label={label} onClick={() => selectTask(id)}>
                <Icon size={20} aria-hidden="true" />
                <span>
                  <strong>{label}</strong>
                  <small>{selectedPreset?.name || prefs[id]}</small>
                </span>
              </button>
            );
          })}
        </div>

        <div className="lore-model-content" ref={contentRef}>
          <details className="lore-model-bundles">
            <summary>
              <Layers size={17} aria-hidden="true" />
              <span>Preset profiles</span>
              <span className="lore-model-bundle-current">{activeBundle?.name || 'Custom mix'}</span>
              <ChevronDown size={17} aria-hidden="true" className="lore-model-bundle-chevron" />
            </summary>
            <div className="lore-model-bundle-grid">
              {MODEL_BUNDLES.map((bundle) => (
                <button
                  key={bundle.id}
                  type="button"
                  aria-pressed={activeBundle?.id === bundle.id}
                  disabled={TASKS.some(({ id }) => unavailable.has(`${id}:${bundle.models[id]}`))}
                  onClick={() => {
                    ModelPreferencesService.savePreferences(bundle.models);
                    setStatusMessage(bundle.name + ' profile applied.');
                  }}
                >
                  <span>{bundle.name}</span>
                  {activeBundle?.id === bundle.id && <Check size={15} aria-hidden="true" />}
                  <small>{bundle.description}</small>
                </button>
              ))}
            </div>
          </details>

          <fieldset className="lore-model-options" aria-describedby="lore-model-task-description">
            <legend>{taskMeta.title}</legend>
            <p id="lore-model-task-description">{taskMeta.subtitle}</p>
            {requiresFallback && <p role="status">Your selected model is unavailable. Lore will try a compatible preset.</p>}
            {getPresetsForTask(activeTask).map((preset, index) => {
              const selected = prefs[activeTask] === preset.id;
              const disabled = unavailable.has(`${activeTask}:${preset.id}`);
              const modelNameId = 'lore-model-name-' + index;
              const modelDetailId = 'lore-model-detail-' + index;
              return (
                <label className="lore-model-option" key={preset.id} data-selected={selected}>
                  <input
                    type="radio"
                    name={'lore-model-' + activeTask}
                    value={preset.id}
                    checked={selected}
                    disabled={disabled}
                    aria-labelledby={modelNameId}
                    aria-describedby={modelDetailId}
                    onChange={() => {
                      ModelPreferencesService.savePreferences({ [activeTask]: preset.id });
                      setStatusMessage(preset.name + ' selected.');
                    }}
                  />
                  <span className="lore-model-option-text">
                    <span className="lore-model-option-heading">
                      <strong id={modelNameId}>{preset.name}</strong>
                      <small>{preset.provider}</small>
                      {preset.badge && <small data-free={preset.badge === 'Free'}>{preset.badge}</small>}
                    </span>
                    <span id={modelDetailId} className="lore-model-option-detail">
                      <span>{disabled ? 'Currently unavailable on OpenRouter.' : preset.description}</span>
                      <span className="lore-model-option-pricing">{preset.pricing.label}</span>
                    </span>
                    <code>{preset.id}</code>
                  </span>
                </label>
              );
            })}
          </fieldset>
        </div>
      </div>

      <footer className="lore-model-footer">
        <button type="button" className="lore-model-reset" onClick={resetDefaults}>
          <RotateCcw size={16} aria-hidden="true" /> Reset defaults
        </button>
        <span className="lore-model-save-note">Saved automatically</span>
        <button type="button" className="lore-model-done" onClick={onClose}>Done</button>
        <span className="sr-only" role="status">{statusMessage}</span>
      </footer>
    </dialog>
  );
};
