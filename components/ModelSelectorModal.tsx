import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowLeft, ChevronRight, Coins, Headphones, Image, Layers, Mic, PenLine,
  SlidersHorizontal, Sparkles, X, type LucideIcon,
} from 'lucide-react';
import {
  MODEL_BUNDLES, MODEL_TASK_META, ModelPreferencesService, findPreset, getPresetsForTask,
  type ModelPreferences, type ModelTask,
} from '../services/models';
import { useModalDialog } from '../hooks/useModalDialog';
import { CostTracker } from './CostTracker';
import './model-settings.css';

type ModelPage = 'overview' | 'setups' | 'tasks' | 'usage' | ModelTask;

const TASKS = [
  { id: 'writing', icon: PenLine },
  { id: 'editing', icon: Sparkles },
  { id: 'image', icon: Image },
  { id: 'transcription', icon: Mic },
  { id: 'tts', icon: Headphones },
] as const;

function SettingsRow({ icon: Icon, label, detail, onClick }: {
  icon: LucideIcon;
  label: string;
  detail?: string;
  onClick: () => void;
}) {
  return (
    <button type="button" className="lore-model-row" onClick={onClick}>
      <Icon size={20} className="lore-model-row-icon" aria-hidden="true" />
      <span className="lore-model-row-text">
        <strong>{label}</strong>
        {detail && <span>{detail}</span>}
      </span>
      <ChevronRight size={18} className="lore-model-row-arrow" aria-hidden="true" />
    </button>
  );
}

function TaskModelOptions({ task, selectedId, unavailable, onSelect }: {
  task: ModelTask;
  selectedId: string;
  unavailable: Set<string>;
  onSelect: (modelId: string) => void;
}) {
  const [showDetails, setShowDetails] = useState(false);

  return (
    <>
      <p className="lore-model-intro">{MODEL_TASK_META[task].subtitle} Changes save automatically.</p>
      {unavailable.has(task + ':' + selectedId) && (
        <p className="lore-model-warning" role="status">
          Your selected model is temporarily unavailable. Lore will try a compatible model.
        </p>
      )}
      <button type="button" className="lore-model-show-details" aria-pressed={showDetails} onClick={() => setShowDetails((visible) => !visible)}>
        Pricing and model IDs
      </button>
      <fieldset className="lore-model-choices">
        <legend className="sr-only">Models for {MODEL_TASK_META[task].title.toLowerCase()}</legend>
        {getPresetsForTask(task).map((preset, index) => {
          const disabled = unavailable.has(task + ':' + preset.id);
          const descriptionId = 'lore-model-description-' + index;
          const detailsId = 'lore-model-details-' + index;
          return (
            <label key={preset.id} className="lore-model-choice">
              <span className="lore-model-row-text">
                <strong id={'lore-model-name-' + index}>{preset.name}</strong>
                <span id={descriptionId}>{disabled ? 'Temporarily unavailable' : preset.description}</span>
                {showDetails && (
                  <span className="lore-model-technical" id={detailsId}>
                    {preset.provider} · {preset.pricing.label}
                    <code>{preset.id}</code>
                  </span>
                )}
              </span>
              <input
                type="radio"
                name={'lore-model-' + task}
                value={preset.id}
                checked={selectedId === preset.id}
                disabled={disabled}
                aria-labelledby={'lore-model-name-' + index}
                aria-describedby={showDetails ? descriptionId + ' ' + detailsId : descriptionId}
                onChange={() => onSelect(preset.id)}
              />
            </label>
          );
        })}
      </fieldset>
    </>
  );
}

export function ModelSelectorModal({ onClose }: { onClose: () => void }) {
  const [prefs, setPrefs] = useState(() => ModelPreferencesService.getPreferences());
  const [page, setPage] = useState<ModelPage>('overview');
  const [pendingBundleId, setPendingBundleId] = useState<string>();
  const [announcement, setAnnouncement] = useState('');
  const [saveError, setSaveError] = useState(false);
  const [unavailable, setUnavailable] = useState<Set<string>>(() => new Set());
  const dialogRef = useModalDialog();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => ModelPreferencesService.subscribe(setPrefs), []);
  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/ai/models', { signal: controller.signal, cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) return;
        const data = await response.json() as { unavailable?: Array<{ task: string; id: string }> };
        if (Array.isArray(data.unavailable) && !controller.signal.aborted) {
          setUnavailable(new Set(data.unavailable.map(({ task, id }) => task + ':' + id)));
        }
      })
      .catch(() => { /* Saved presets remain usable while the catalog is unreachable. */ });
    return () => controller.abort();
  }, []);

  useLayoutEffect(() => {
    contentRef.current?.scrollTo(0, 0);
    headingRef.current?.focus({ preventScroll: true });
  }, [page]);

  const activeBundle = MODEL_BUNDLES.find((bundle) => TASKS.every(({ id }) => prefs[id] === bundle.models[id]));
  const pendingBundle = MODEL_BUNDLES.find((bundle) => bundle.id === pendingBundleId);
  const activeTask = TASKS.find(({ id }) => id === page)?.id;
  const usesFallback = (models: ModelPreferences) => TASKS.some(({ id }) => unavailable.has(id + ':' + models[id]));
  const overview = page === 'overview';
  const title = activeTask ? MODEL_TASK_META[activeTask].title : {
    overview: 'AI settings',
    setups: 'Choose a setup',
    tasks: 'Customize models',
    usage: 'Usage and cost',
  }[page as Exclude<ModelPage, ModelTask>];
  const canApply = pendingBundle && pendingBundle.id !== activeBundle?.id
    && (pendingBundle.id === 'balanced' || !usesFallback(pendingBundle.models));

  const navigate = (next: ModelPage) => {
    setSaveError(false);
    setPage(next);
  };

  const savePreferences = (next: Partial<ModelPreferences>, message: string) => {
    try {
      ModelPreferencesService.savePreferences(next);
      setAnnouncement(message);
      setSaveError(false);
      return true;
    } catch {
      setSaveError(true);
      return false;
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="lore-model-dialog"
      aria-labelledby="lore-model-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <header className="lore-model-header">
        {!overview && (
          <button type="button" className="lore-model-icon-button lore-model-back" aria-label={activeTask ? 'Back to model categories' : 'Back to AI settings'} onClick={() => navigate(activeTask ? 'tasks' : 'overview')}>
            <ArrowLeft size={21} aria-hidden="true" />
          </button>
        )}
        <h2 id="lore-model-title" ref={headingRef} tabIndex={-1}>{title}</h2>
        <button type="button" className="lore-model-icon-button" aria-label="Close AI settings" onClick={onClose}>
          <X size={20} aria-hidden="true" />
        </button>
      </header>

      <div className="lore-model-content" ref={contentRef}>
        {overview && (
          <>
            <section className="lore-model-current" aria-labelledby="lore-model-current-title">
              <p>Current setup</p>
              <h3 id="lore-model-current-title">{activeBundle?.name ?? 'Custom setup'}</h3>
              <p>{activeBundle?.description ?? 'You’ve chosen individual models for your book.'}</p>
            </section>
            {usesFallback(prefs) && (
              <p className="lore-model-warning" role="status">
                A selected model is temporarily unavailable. Lore will try a compatible model.
              </p>
            )}
            <div className="lore-model-list">
              <SettingsRow icon={Layers} label="Change setup" detail="Choose one setup for your whole book" onClick={() => {
                setPendingBundleId(activeBundle?.id);
                navigate('setups');
              }} />
              <SettingsRow icon={SlidersHorizontal} label="Customize models" detail="Choose a model for each task" onClick={() => navigate('tasks')} />
              <SettingsRow icon={Coins} label="Usage and cost" onClick={() => navigate('usage')} />
            </div>
          </>
        )}
        {page === 'setups' && (
          <>
            <p className="lore-model-intro">A setup chooses models for writing, editing, artwork, and audio together.</p>
            <fieldset className="lore-model-choices">
              <legend className="sr-only">Book setup</legend>
              {MODEL_BUNDLES.map((bundle) => {
                const fallback = usesFallback(bundle.models);
                const disabled = fallback && bundle.id !== 'balanced';
                const inUse = activeBundle?.id === bundle.id;
                return (
                  <label key={bundle.id} className="lore-model-choice">
                    <span className="lore-model-row-text">
                      <strong id={'setup-name-' + bundle.id}>{bundle.name}</strong>
                      <span id={'setup-description-' + bundle.id}>
                        {bundle.description}
                        {disabled ? ' Temporarily unavailable.' : fallback ? ' Some tasks may use a fallback.' : ''}
                      </span>
                      {inUse && <span id={'setup-status-' + bundle.id} className="lore-model-in-use">In use</span>}
                    </span>
                    <input
                      type="radio"
                      name="lore-model-setup"
                      value={bundle.id}
                      checked={pendingBundleId === bundle.id}
                      disabled={disabled}
                      aria-labelledby={'setup-name-' + bundle.id}
                      aria-describedby={'setup-description-' + bundle.id + (inUse ? ' setup-status-' + bundle.id : '')}
                      onChange={() => setPendingBundleId(bundle.id)}
                    />
                  </label>
                );
              })}
            </fieldset>
          </>
        )}
        {page === 'tasks' && (
          <div className="lore-model-list">
            {TASKS.map(({ id, icon }) => (
              <SettingsRow key={id} icon={icon} label={MODEL_TASK_META[id].title} detail={findPreset(id, prefs[id]).name} onClick={() => navigate(id)} />
            ))}
          </div>
        )}
        {activeTask && (
          <TaskModelOptions
            key={activeTask}
            task={activeTask}
            selectedId={prefs[activeTask]}
            unavailable={unavailable}
            onSelect={(id) => savePreferences({ [activeTask]: id }, findPreset(activeTask, id).name + ' selected.')}
          />
        )}
        {page === 'usage' && <CostTracker />}
      </div>

      {saveError && <p className="lore-model-error" role="alert">Couldn’t save this change. Try again.</p>}
      <span className="sr-only" role="status">{announcement}</span>
      <footer className="lore-model-footer">
        {page === 'setups' ? (
          <>
            <button type="button" className="lore-model-cancel" onClick={() => navigate('overview')}>Cancel</button>
            <button type="button" disabled={!canApply} onClick={() => {
              if (canApply && savePreferences(pendingBundle.models, pendingBundle.name + ' setup applied.')) navigate('overview');
            }}>Apply setup</button>
          </>
        ) : <button type="button" onClick={onClose}>Done</button>}
      </footer>
    </dialog>
  );
}
