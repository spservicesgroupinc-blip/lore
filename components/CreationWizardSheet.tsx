import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { usePhoneLayout } from '../hooks/usePhoneLayout';
import { ArrowRight, ChevronLeft, Plus, Users, X, Check } from 'lucide-react';
import {
  SourceType, type BookProject, type CharacterBibleEntry, type ChildrensConfig,
  type PictureBookCreationStep, type Source, type VaultCharacter,
} from '../types';
import { createNewVaultCharacter, getCharacterSheetImage, snapshotVaultCharacterToBook } from '../services/characterVault';
import {
  CHILDRENS_AGE_GROUPS, CHILDRENS_ART_STYLE_PRESETS, CHILDRENS_STORY_STYLES, CHILDRENS_TRIM_SIZES,
  createDefaultChildrensConfig, toDataUri,
} from '../services/kidsPresets';
import { getStoryPageTarget } from '../services/pictureBookBuild';
import { ArtStylePreview } from './ArtStylePreview';
import { LibraryDialog } from './LibraryChrome';
import { SourceInput } from './SourceInput';
import { SwipeToConfirm } from './SwipeToConfirm';
import './picture-creation.css';
import './swipe-to-confirm.css';

const STEPS = ['Story Notes', 'Book Style', 'Characters', 'Review'] as const;
const LENGTHS = [
  { count: 12, hint: 'Short bedtime' },
  { count: 16, hint: 'Classic picture book' },
  { count: 24, hint: 'Room to explore' },
  { count: 32, hint: 'A big adventure' },
];
const STYLES = [
  { id: 'watercolor', label: 'Watercolor', hint: 'Soft painted washes' },
  { id: 'gouache', label: 'Cozy Gouache', hint: 'Rich matte brushwork' },
  { id: '3d-storybook', label: '3D Animated', hint: 'Soft sculpted detail' },
  { id: 'ink-wash', label: 'Classic Ink & Wash', hint: 'Airy ink linework' },
  { id: 'paper-cutout', label: 'Paper Collage', hint: 'Layered cut paper' },
  { id: 'pastel', label: 'Chalk Pastel', hint: 'Soft, glowing textures' },
] as const;

interface Props {
  project: BookProject;
  vaultCharacters: VaultCharacter[];
  onPatch: (update: (current: BookProject) => BookProject) => void;
  onSaveCharacter: (character: VaultCharacter) => void;
  onBack: () => void;
  onCreate: () => void;
  phoneBack?: RefObject<(() => boolean) | null>;
  onClose: () => void;
}

function CharacterAvatar({ name, image }: { name: string; image?: string }) {
  return <span className="creation-avatar" aria-hidden="true">{image ? <img src={toDataUri(image)} alt="" /> : name.trim().charAt(0).toUpperCase() || '?'}</span>;
}

function CharacterRoster({ characters, onRemove }: { characters: CharacterBibleEntry[]; onRemove?: (id: string) => void }) {
  if (!characters.length) return <p className="creation-muted">No characters selected.</p>;
  return (
    <ul className="creation-list">
      {characters.map((character) => (
        <li key={character.id} className="creation-character">
          <CharacterAvatar name={character.name} image={getCharacterSheetImage(character) || character.sourcePhotoBase64} />
          <span><strong>{character.name}</strong><small>{character.visualDescriptor || character.role}</small></span>
          {onRemove && <button type="button" className="lore-icon-button" aria-label={`Remove ${character.name}`} onClick={() => onRemove(character.id)}><X size={17} aria-hidden="true" /></button>}
        </li>
      ))}
    </ul>
  );
}

function VaultPicker({ vault, roster, onDone, onClose }: {
  vault: VaultCharacter[];
  roster: CharacterBibleEntry[];
  onDone: (ids: Set<string>) => void;
  onClose: () => void;
}) {
  const [selected, setSelected] = useState(() => new Set(roster.flatMap((character) => character.vaultCharacterId ? [character.vaultCharacterId] : [])));
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);
  const removable = new Set(vault.map((character) => character.id));
  const removed = roster.filter((character) => character.vaultCharacterId && removable.has(character.vaultCharacterId) && !selected.has(character.vaultCharacterId));
  return (
    <LibraryDialog title="Saved Characters" onClose={onClose}>
      {(dismiss) => (
        <div className="creation-vault">
          {!vault.length && <p className="creation-muted">Your saved characters will appear here.</p>}
          {vault.map((character) => (
            <label className="creation-character" key={character.id}>
              <CharacterAvatar name={character.name} image={character.turnaroundSheetUrl || character.sourcePhotoData || character.sourcePhotos?.[0]} />
              <span><strong>{character.name}</strong><small>{character.role}</small></span>
              <input type="checkbox" checked={selected.has(character.id)} onChange={(event) => {
                const next = new Set(selected);
                if (event.target.checked) next.add(character.id);
                else next.delete(character.id);
                setSelected(next);
              }} />
            </label>
          ))}
          {confirmingRemoval ? (
            <div className="creation-vault-confirm" role="alertdialog" aria-labelledby="creation-vault-remove-message">
              <p id="creation-vault-remove-message">
                <strong>{removed.map((character) => character.name).join(', ')}</strong>{' '}
                {removed.length === 1 ? 'will be removed from this book.' : `will be removed from this book (${removed.length} characters).`}{' '}
                Your saved characters are not deleted from the vault.
              </p>
              <div className="creation-vault-confirm-actions">
                <button type="button" className="library-secondary" autoFocus onClick={() => {
                  const restored = new Set(selected);
                  removed.forEach((character) => {
                    if (character.vaultCharacterId) restored.add(character.vaultCharacterId);
                  });
                  setSelected(restored);
                  setConfirmingRemoval(false);
                }}>Keep them</button>
                <button type="button" className="library-primary" onClick={() => dismiss(() => onDone(selected))}>
                  Remove {removed.length === 1 ? 'character' : `${removed.length} characters`}
                </button>
              </div>
            </div>
          ) : (
            <button type="button" className="library-primary" onClick={() => {
              if (removed.length) setConfirmingRemoval(true);
              else dismiss(() => onDone(selected));
            }}>Done</button>
          )}
        </div>
      )}
    </LibraryDialog>
  );
}

export function CreationWizardSheet({ project, vaultCharacters, onPatch, onSaveCharacter, onBack, onCreate, phoneBack, onClose }: Props) {
  const phone = usePhoneLayout();
  const [showCharacterForm, setShowCharacterForm] = useState(false);
  const [wizardStep, setWizardStep] = useState<PictureBookCreationStep>(project.pictureBookCreationStep ?? 0);
  const [returnToReview, setReturnToReview] = useState(false);
  const [showVault, setShowVault] = useState(false);
  const [characterName, setCharacterName] = useState('');
  const [characterDescription, setCharacterDescription] = useState('');
  const [saveToVault, setSaveToVault] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const config = createDefaultChildrensConfig(project.childrensConfig);
  const storyTarget = getStoryPageTarget(project);
  const characters = project.characterBible ?? [];
  const draftId = `story-note:${project.id}`;
  const draft = project.sources.find((source) => source.id === draftId)?.content ?? '';
  const storySources = project.sources.filter((source) => source.id !== draftId);
  const hasSource = Boolean(draft.trim() || storySources.some((source) => source.content.trim() || source.transcription?.trim()));
  const processing = project.sources.some((source) => source.isProcessing);
  const canBuild = !processing && project.sources.some((source) =>
    source.type === SourceType.AUDIO ? source.transcription?.trim() || source.rawTranscript?.trim() : source.content.trim()
  );
  const style = CHILDRENS_ART_STYLE_PRESETS.find((preset) => preset.id === config.artStylePreset);
  const layoutMode = project.pictureBookLayoutMode ?? 'full-bleed';
  const layoutLabel = layoutMode === 'facing' ? 'Facing spreads' : 'Text on artwork';
  const noteCount = project.sources.filter((source) => source.type === SourceType.TEXT && source.content.trim()).length;

  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [wizardStep]);

  const updateSources = (update: (sources: Source[]) => Source[]) =>
    onPatch((current) => ({ ...current, sources: update(current.sources) }));

  const updateDraft = (content: string) => updateSources((sources) => {
    const others = sources.filter((source) => source.id !== draftId);
    return content ? [...others, { id: draftId, type: SourceType.TEXT, content, name: 'Story note', isProcessing: false }] : others;
  });

  const saveDraft = (nextStep?: PictureBookCreationStep) => {
    const id = crypto.randomUUID();
    onPatch((current) => ({
      ...current,
      pictureBookCreationStep: nextStep ?? current.pictureBookCreationStep,
      sources: current.sources.flatMap((source) =>
        source.id !== draftId ? [source] : source.content.trim() ? [{ ...source, id, content: source.content.trim() }] : []
      ),
    }));
  };

  const goTo = (next: PictureBookCreationStep) => {
    setWizardStep(next);
    onPatch((current) => ({ ...current, pictureBookCreationStep: next }));
  };

  const advance = () => {
    const nextStep = returnToReview ? 3 : wizardStep === 0 ? 1 : wizardStep === 1 ? 2 : 3;
    setReturnToReview(false);
    if (wizardStep === 0) saveDraft(nextStep);
    else goTo(nextStep);
  };

  const goBack = () => {
    if (returnToReview) {
      setReturnToReview(false);
      if (wizardStep === 0) saveDraft(3);
      else goTo(3);
      return true;
    }
    if (wizardStep === 0) return false;
    goTo((wizardStep - 1) as PictureBookCreationStep);
    return true;
  };

  useEffect(() => {
    if (!phoneBack || !phone) return;
    phoneBack.current = goBack;
    return () => { phoneBack.current = null; };
  });

  const updateConfig = (patch: Partial<ChildrensConfig>) => onPatch((current) => ({
    ...current, childrensConfig: createDefaultChildrensConfig({ ...current.childrensConfig, ...patch }),
  }));

  const updateLayoutMode = (mode: 'full-bleed' | 'facing') => onPatch((current) => ({
    ...current, pictureBookLayoutMode: mode,
  }));

  const saveVaultSelection = (ids: Set<string>) => {
    const available = new Set(vaultCharacters.map((character) => character.id));
    const existing = new Set(characters.map((character) => character.vaultCharacterId));
    const selected = characters.filter((character) => !character.vaultCharacterId || !available.has(character.vaultCharacterId) || ids.has(character.vaultCharacterId));
    for (const character of vaultCharacters) {
      if (ids.has(character.id) && !existing.has(character.id)) selected.push(snapshotVaultCharacterToBook(character));
    }
    onPatch((current) => ({ ...current, characterBible: selected }));
  };

  const addCharacter = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!characterName.trim() || !characterDescription.trim()) return;
    const vaultCharacter = createNewVaultCharacter({
      name: characterName.trim(), lockedArtStyle: config.artStylePreset,
      lockedArtStylePrompt: config.artStylePrompt,
      visualDNA: { buildAndScale: '', faceAndFeatures: characterDescription.trim(), exactMarkings: '', colors: '', signatureDetails: '', neverChangeRules: '' },
    });
    const character = saveToVault
      ? { ...snapshotVaultCharacterToBook(vaultCharacter), visualDescriptor: characterDescription.trim() }
      : { id: crypto.randomUUID(), name: characterName.trim(), role: 'Story character', visualDescriptor: characterDescription.trim() };
    if (saveToVault) onSaveCharacter(vaultCharacter);
    onPatch((current) => ({ ...current, characterBible: [...(current.characterBible ?? []), character] }));
    setCharacterName('');
    setCharacterDescription('');
    setSaveToVault(false);
    setShowCharacterForm(false);
  };

  const hasCharacterDraft = Boolean(characterName.trim() || characterDescription.trim());
  const reviewLabel = characters.length || hasCharacterDraft ? 'Review Book' : 'Skip for now';
  const stepLabels = ['Next: Book Style', 'Next: Characters', reviewLabel];
  const nextLabel = returnToReview ? 'Back to review' : stepLabels[wizardStep];
  const roster = characters.length > 0 && (
    <section className="creation-roster">
      <h2>In your story</h2>
      <CharacterRoster characters={characters} onRemove={(id) => onPatch((current) => ({
        ...current, characterBible: current.characterBible?.filter((character) => character.id !== id),
      }))} />
    </section>
  );

  const isLastStep = wizardStep === 3;
  const isFirstStep = wizardStep === 0;

  return (
    <LibraryDialog title="Create Picture Book" onClose={onClose} wide>
      {(dismiss) => (
        <div className="picture-creation wizard-sheet">
          <a href="#wizard-content" className="lore-skip-link">Skip to wizard content</a>
          <header className="wizard-header">
            <button type="button" className="lore-icon-button" aria-label={returnToReview ? 'Back to review' : wizardStep ? 'Previous step' : 'Cancel'} onClick={() => { if (!goBack()) { dismiss(onBack); } }}><ChevronLeft size={21} aria-hidden="true" /></button>
            <div className="wizard-stepper" role="progressbar" aria-valuenow={wizardStep + 1} aria-valuemin={1} aria-valuemax={4}>
              {STEPS.map((step, idx) => (
                <div key={step} className={`wizard-step ${idx < wizardStep ? 'complete' : idx === wizardStep ? 'current' : ''} ${idx === wizardStep ? 'current' : ''}`}>
                  <span className="wizard-step-dot" aria-hidden="true">
                    {idx < wizardStep ? <Check size={14} /> : <span>{idx + 1}</span>}
                  </span>
                  <span className="wizard-step-label">{step}</span>
                </div>
              ))}
            </div>
            <button type="button" className="library-text-button" onClick={() => dismiss(onBack)}>Cancel</button>
          </header>

          <main id="wizard-content" className="wizard-content mobile-action-content">
            <h1 ref={heading} tabIndex={-1}>{STEPS[wizardStep]}</h1>

            {wizardStep === 0 && (
              <>
                <p className="creation-intro">Describe your story idea, scenes, or details below. You can add more than one note—each note helps shape your book.</p>
                <SourceInput sources={project.sources} onPatchSources={updateSources} afterComposer={phone ? undefined : undefined} storyComposer={{
                  sourceId: draftId, note: draft, onNoteChange: updateDraft, onAddNote: () => saveDraft(), showNoteCount: true,
                }} />
              </>
            )}

            {wizardStep === 1 && (
              <>
                <section className="creation-choice-section" aria-labelledby="creation-length">
                  <h2 id="creation-length">Story pages</h2>
                  <div className="creation-choices creation-length">
                    {(!LENGTHS.some(({ count }) => count === storyTarget) ? [...LENGTHS, { count: storyTarget, hint: 'Saved length' }] : LENGTHS).map(({ count, hint }) => (
                      <button type="button" key={count} aria-pressed={storyTarget === count} onClick={() => updateConfig({ targetPageCount: count + 4 })}>
                        <strong>{count} pages</strong><small>{hint}</small>
                      </button>
                    ))}
                  </div>
                </section>
                <section className="creation-choice-section" aria-labelledby="creation-layout">
                  <h2 id="creation-layout">Page layout</h2>
                  <div className="creation-choices creation-layout">
                    <button type="button" aria-pressed={layoutMode === 'full-bleed'} onClick={() => updateLayoutMode('full-bleed')}>
                      <strong>Text on artwork</strong><small>Edge-to-edge art, with story text in a clear band over the picture.</small>
                    </button>
                    <button type="button" aria-pressed={layoutMode === 'facing'} onClick={() => updateLayoutMode('facing')}>
                      <strong>Facing spreads</strong><small>A full-page illustration paired with its own story-text page.</small>
                    </button>
                  </div>
                </section>
                <section className="creation-choice-section" aria-labelledby="creation-style">
                  <h2 id="creation-style">Art style</h2>
                  <div className="creation-choices creation-styles">
                    {STYLES.map(({ id, label, hint }) => {
                      const preset = CHILDRENS_ART_STYLE_PRESETS.find((candidate) => candidate.id === id);
                      return (
                        <button type="button" key={id} aria-pressed={config.artStylePreset === id} onClick={() => updateConfig({ artStylePreset: id, artStylePrompt: preset?.defaultPrompt })}>
                          <ArtStylePreview preset={id} />
                          <strong>{label}</strong><small>{hint}</small>
                        </button>
                      );
                    })}
                  </div>
                  {!STYLES.some(({ id }) => id === config.artStylePreset) && <p className="creation-muted">Saved style: {style?.label}</p>}
                </section>
                <details className="creation-more">
                  <summary>More book options</summary>
                  <div className="creation-form">
                    <label>Age group<select className="editor-input" value={config.ageGroup} onChange={(event) => updateConfig({ ageGroup: event.target.value as ChildrensConfig['ageGroup'] })}>
                      {CHILDRENS_AGE_GROUPS.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
                    </select></label>
                    <label>Story style<select className="editor-input" value={config.storyStyle} onChange={(event) => updateConfig({ storyStyle: event.target.value as ChildrensConfig['storyStyle'] })}>
                      {CHILDRENS_STORY_STYLES.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
                    </select></label>
                    <label>Trim size<select className="editor-input" value={config.trimSize} onChange={(event) => updateConfig({ trimSize: event.target.value as ChildrensConfig['trimSize'] })}>
                      {Object.values(CHILDRENS_TRIM_SIZES).map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
                    </select></label>
                  </div>
                </details>
              </>
            )}

            {wizardStep === 2 && (
              <>
                <p className="creation-intro"><strong>Optional. </strong>Describe the characters in your story, or choose characters you've already saved to keep their look consistent. New characters use the art style you picked for this book.</p>
                <button type="button" className="library-secondary creation-vault-button" aria-haspopup="dialog" onClick={() => setShowVault(true)}>
                  <Users size={18} aria-hidden="true" /> Open Saved Characters <span>{vaultCharacters.length}</span>
                </button>
                {showVault && <VaultPicker vault={vaultCharacters} roster={characters} onDone={saveVaultSelection} onClose={() => setShowVault(false)} />}
                {phone && roster}
                {phone && <button type="button" className="library-secondary creation-add-character" aria-expanded={showCharacterForm} onClick={() => setShowCharacterForm(!showCharacterForm)}><Plus size={17} aria-hidden="true" /> {showCharacterForm ? 'Hide character form' : 'Add a character'}</button>}
                {(!phone || showCharacterForm) && <form className="creation-form" onSubmit={addCharacter}>
                  <label>Character Name<input className="editor-input" value={characterName} maxLength={100} onChange={(event) => setCharacterName(event.target.value)} /></label>
                  <label>Appearance &amp; Personality<textarea className="editor-input" rows={3} value={characterDescription} maxLength={1600} onChange={(event) => setCharacterDescription(event.target.value)} /></label>
                  <label className="creation-checkbox"><input type="checkbox" checked={saveToVault} onChange={(event) => setSaveToVault(event.target.checked)} /> Save to Character Vault</label>
                  <button type="submit" className="library-secondary" disabled={!characterName.trim() || !characterDescription.trim()}><Plus size={17} aria-hidden="true" /> Add character</button>
                </form>}
                {!phone && roster}
              </>
            )}

            {wizardStep === 3 && (
              <>
                <div className="creation-summary">
                  <section>
                    <div className="creation-summary-heading"><h2>Story Notes <small>{noteCount}</small></h2><button type="button" className="library-text-button" aria-label="Edit story notes" onClick={() => { setReturnToReview(true); goTo(0); }}>Edit</button></div>
                    <ul className="creation-list">{project.sources.map((source) => (
                      <li key={source.id}>
                        {source.type === SourceType.IMAGE && <img className="creation-note-image" src={`data:${source.mimeType};base64,${source.content}`} alt="" />}
                        <strong>{source.name}</strong>
                        {source.type !== SourceType.IMAGE && <p>{source.transcription || source.rawTranscript || (source.type === SourceType.TEXT ? source.content : '')}</p>}
                      </li>
                    ))}</ul>
                  </section>
                  <section>
                    <div className="creation-summary-heading"><h2>Characters</h2><button type="button" className="library-text-button" aria-label="Edit characters" onClick={() => { setReturnToReview(true); goTo(2); }}>Edit</button></div>
                    <CharacterRoster characters={characters} />
                  </section>
                  <section>
                    <div className="creation-summary-heading"><h2>Book Style &amp; Length</h2><button type="button" className="library-text-button" aria-label="Edit book style and length" onClick={() => { setReturnToReview(true); goTo(1); }}>Edit</button></div>
                    <p>{storyTarget} illustrated story pages · {style?.label} · {layoutLabel}</p>
                    <p className="creation-muted">{CHILDRENS_AGE_GROUPS.find(({ id }) => id === config.ageGroup)?.label} · {CHILDRENS_STORY_STYLES.find(({ id }) => id === config.storyStyle)?.label} · {CHILDRENS_TRIM_SIZES[config.trimSize]?.label}</p>
                  </section>
                </div>
              </>
            )}
          </main>

          <footer className="wizard-footer">
            <div className="wizard-footer-hints">
              {wizardStep === 0 && phone && !hasSource && <p>Add a story note or recording to continue.</p>}
              {wizardStep === 1 && <p className="creation-layout-selection">Page layout <strong>{layoutLabel}</strong></p>}
              {wizardStep === 2 && hasCharacterDraft && <p>Use Add character to include your character in the book.</p>}
              {wizardStep === 3 && <p role="status">{processing ? 'Waiting for your materials to finish processing.' : !canBuild ? 'Add a story note or usable reference material to continue.' : 'Lore will write and illustrate every page in the background.'}</p>}
            </div>
            <div className="wizard-footer-actions">
              {!isFirstStep && (
                <button type="button" className="library-secondary" onClick={goBack}>
                  <ChevronLeft size={17} aria-hidden="true" /> Back
                </button>
              )}
              <button
                type="button"
                className="editor-primary wizard-primary"
                disabled={wizardStep === 0 ? !hasSource : wizardStep === 3 && !canBuild}
                onClick={isLastStep ? () => dismiss(onCreate) : advance}
              >
                {isLastStep ? (phone ? 'Create book' : 'Create Complete Book') : nextLabel}
                <ArrowRight size={17} aria-hidden="true" />
              </button>
            </div>
          </footer>
        </div>
      )}
    </LibraryDialog>
  );
}