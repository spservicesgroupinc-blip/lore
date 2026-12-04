import React, { useEffect, useRef, useState } from 'react';
import {
  CharacterOutfit,
  CharacterVisualDNA,
  ChildrensArtStylePreset,
  VaultCharacter,
} from '../types';
import {
  CHILDRENS_ART_STYLE_PRESETS,
  compressImageBase64,
  getArtStyleDefaultPrompt,
  toDataUri,
} from '../services/kidsPresets';
import {
  composeTurnaroundSheetPrompt,
  composeTweakTurnaroundPrompt,
  createNewVaultCharacter,
  hasStructuredDNA,
} from '../services/characterVault';
import {
  generateCharacterVisualDNA,
  generateImageWithMeta,
} from '../services/ai';
import {
  AlertTriangle,
  Camera,
  Check,
  Image as ImageIcon,
  Loader2,
  Palette,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Unlock,
  Wand2,
  X,
} from 'lucide-react';
import { useModalDialog } from '../hooks/useModalDialog';
import { ArtStylePreview } from './ArtStylePreview';
import './character-builder.css';

interface CharacterBuilderModalProps {
  initialCharacter?: VaultCharacter | null;
  onSave: (character: VaultCharacter) => void;
  onClose: () => void;
}

type BuilderStep = 'style' | 'details' | 'artwork';

const BUILDER_STEPS: Array<{ id: BuilderStep; label: string }> = [
  { id: 'style', label: 'Art style' },
  { id: 'details', label: 'Character' },
  { id: 'artwork', label: 'Artwork' },
];

const makeId = () => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
};

export const CharacterBuilderModal: React.FC<CharacterBuilderModalProps> = ({
  initialCharacter,
  onSave,
  onClose,
}) => {
  const dialogRef = useModalDialog();

  const [draft, setDraft] = useState<VaultCharacter>(() =>
    initialCharacter
      ? {
          ...initialCharacter,
          visualDNA: { ...initialCharacter.visualDNA },
          outfits: (initialCharacter.outfits || []).map((o) => ({ ...o })),
          sourcePhotos: Array.isArray(initialCharacter.sourcePhotos)
            ? [...initialCharacter.sourcePhotos]
            : initialCharacter.sourcePhotoData
              ? [initialCharacter.sourcePhotoData]
              : [],
        }
      : createNewVaultCharacter()
  );

  const [step, setStep] = useState<BuilderStep>(() => {
    if (!initialCharacter) return 'style';
    return initialCharacter.turnaroundSheetUrl ? 'artwork' : 'details';
  });
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const [tweakInput, setTweakInput] = useState('');
  const [isAnalyzingDNA, setIsAnalyzingDNA] = useState(false);
  const [isGeneratingSheet, setIsGeneratingSheet] = useState(false);
  const [isTweakingSheet, setIsTweakingSheet] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const tweakInputRef = useRef<HTMLInputElement | null>(null);

  const isLocked = draft.status === 'locked';
  const photos = draft.sourcePhotos || [];
  const description = draft.visualDNA.faceAndFeatures || '';
  const styleLabel =
    CHILDRENS_ART_STYLE_PRESETS.find((p) => p.id === draft.lockedArtStyle)?.label ||
    draft.lockedArtStyle;
  const resolvedArtStylePrompt =
    draft.lockedArtStyle === 'custom'
      ? draft.lockedArtStylePrompt || getArtStyleDefaultPrompt('custom')
      : draft.lockedArtStylePrompt || getArtStyleDefaultPrompt(draft.lockedArtStyle);

  const updateField = <K extends keyof VaultCharacter>(
    key: K,
    value: VaultCharacter[K]
  ) => {
    setDraft((prev) => ({
      ...prev,
      [key]: value,
      lastModified: Date.now(),
    }));
  };

  const updateDNA = <K extends keyof CharacterVisualDNA>(
    key: K,
    value: string
  ) => {
    setDraft((prev) => ({
      ...prev,
      visualDNA: {
        ...prev.visualDNA,
        [key]: value,
      },
      lastModified: Date.now(),
    }));
  };

  const handleArtStyleChange = (preset: ChildrensArtStylePreset) => {
    setDraft((prev) => ({
      ...prev,
      lockedArtStyle: preset,
      lockedArtStylePrompt:
        preset === 'custom'
          ? prev.lockedArtStylePrompt || getArtStyleDefaultPrompt('custom')
          : getArtStyleDefaultPrompt(preset),
      lastModified: Date.now(),
    }));
  };

  const handleStylePromptChange = (value: string) => {
    setDraft((prev) => ({
      ...prev,
      lockedArtStylePrompt: value,
      lockedArtStyle:
        CHILDRENS_ART_STYLE_PRESETS.find((p) => p.defaultPrompt === value)?.id ||
        'custom',
      lastModified: Date.now(),
    }));
  };

  const handlePhotoUpload = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = Array.from(event.target.files || []);
    if (files.length === 0) return;
    setError(null);

    const remainingSlots = Math.max(0, 3 - photos.length);
    if (remainingSlots === 0) {
      setError('You can attach up to 3 reference photos per character.');
      event.target.value = '';
      return;
    }

    const toProcess = files.slice(0, remainingSlots);
    const loaded: string[] = [];

    for (const file of toProcess) {
      const dataUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = (e) => resolve(String(e.target?.result || ''));
        reader.onerror = () => resolve('');
        reader.readAsDataURL(file);
      });
      if (dataUrl) {
        const compressed = await compressImageBase64(dataUrl, 1024, 0.88);
        if (compressed) loaded.push(compressed);
      }
    }

    if (loaded.length > 0) {
      const nextPhotos = [...photos, ...loaded].slice(0, 3);
      setDraft((prev) => ({
        ...prev,
        sourcePhotos: nextPhotos,
        sourcePhotoData: nextPhotos[0],
        lastModified: Date.now(),
      }));
    }

    event.target.value = '';
  };

  const handleRemovePhoto = (index: number) => {
    const nextPhotos = photos.filter((_, i) => i !== index);
    setDraft((prev) => ({
      ...prev,
      sourcePhotos: nextPhotos,
      sourcePhotoData: nextPhotos[0],
      lastModified: Date.now(),
    }));
  };

  const handleAutoFillDNA = async () => {
    if (!description.trim() && photos.length === 0) {
      setError(
        'Enter a brief character description or upload 1–3 reference photos first.'
      );
      return;
    }
    setIsAnalyzingDNA(true);
    setError(null);
    setStatusMessage(null);

    try {
      const result = await generateCharacterVisualDNA({
        description: description.trim(),
        photos: photos.map((p) => toDataUri(p)),
        name: draft.name.trim(),
        role: draft.role.trim(),
        artStylePrompt: resolvedArtStylePrompt,
      });

      const generatedOutfits: CharacterOutfit[] =
        result.outfits.length > 0
          ? result.outfits.map((o) => ({
              id: makeId(),
              name: o.name || 'Outfit',
              description: o.description || '',
            }))
          : draft.outfits;

      setDraft((prev) => ({
        ...prev,
        name: prev.name.trim() || result.suggestedName || prev.name,
        role: prev.role.trim() || result.suggestedRole || prev.role,
        visualDNA: {
          buildAndScale: result.visualDNA.buildAndScale || prev.visualDNA.buildAndScale,
          faceAndFeatures:
            result.visualDNA.faceAndFeatures || prev.visualDNA.faceAndFeatures,
          exactMarkings: result.visualDNA.exactMarkings || prev.visualDNA.exactMarkings,
          colors: result.visualDNA.colors || prev.visualDNA.colors,
          signatureDetails:
            result.visualDNA.signatureDetails || prev.visualDNA.signatureDetails,
          neverChangeRules:
            result.visualDNA.neverChangeRules || prev.visualDNA.neverChangeRules,
        },
        outfits:
          prev.outfits.length <= 1 && !prev.outfits[0]?.description?.trim()
            ? generatedOutfits
            : prev.outfits,
        lastModified: Date.now(),
      }));
      setStatusMessage('Appearance details updated.');
    } catch (e: any) {
      setError(e?.message || 'Could not analyze character details.');
    } finally {
      setIsAnalyzingDNA(false);
    }
  };

  const handleGenerateTurnaround = async () => {
    if (!draft.name.trim()) {
      setError('Please enter a character name first.');
      return;
    }
    if (!hasStructuredDNA(draft.visualDNA) && photos.length === 0) {
      setError(
        'Add a short description or a reference photo first.'
      );
      return;
    }

    setIsGeneratingSheet(true);
    setError(null);
    setStatusMessage(null);

    try {
      const prompt = composeTurnaroundSheetPrompt(
        draft,
        resolvedArtStylePrompt,
        photos.length
      );
      const refImages = photos.map((p) => toDataUri(p));
      const refLabels = photos.map(
        (_, i) => `Reference ${i + 1} = Real reference photo #${i + 1} of ${draft.name.trim()}`
      );

      const res = await generateImageWithMeta(prompt, '16:9', {
        mode: 'turnaround-sheet',
        referenceImages: refImages.length > 0 ? refImages : undefined,
        referenceLabels: refLabels.length > 0 ? refLabels : undefined,
      });

      const compressed = await compressImageBase64(res.image, 1600, 0.92);
      setDraft((prev) => ({
        ...prev,
        previousTurnaroundSheetUrl: prev.turnaroundSheetUrl || prev.previousTurnaroundSheetUrl,
        turnaroundSheetUrl: compressed,
        lastModified: Date.now(),
      }));
      setStatusMessage(res.warning || 'Artwork ready to review.');
    } catch (e: any) {
      setError(e?.message || 'Failed to generate 3-view turnaround sheet.');
    } finally {
      setIsGeneratingSheet(false);
    }
  };

  const handleTweakSheet = async () => {
    if (!draft.turnaroundSheetUrl) return;
    if (!tweakInput.trim()) {
      setError('Enter a short tweak instruction (e.g., "make ears floppier, red collar").');
      return;
    }

    setIsTweakingSheet(true);
    setError(null);
    setStatusMessage(null);

    try {
      const prompt = composeTweakTurnaroundPrompt(
        draft,
        resolvedArtStylePrompt,
        tweakInput.trim()
      );
      const res = await generateImageWithMeta(prompt, '16:9', {
        mode: 'tweak-sheet',
        referenceImages: [toDataUri(draft.turnaroundSheetUrl)],
        referenceLabels: [
          `Reference 1 = Existing 3-view turnaround sheet for ${draft.name || 'Character'}`,
        ],
      });
      const compressed = await compressImageBase64(res.image, 1600, 0.92);
      setDraft((prev) => ({
        ...prev,
        previousTurnaroundSheetUrl: prev.turnaroundSheetUrl,
        turnaroundSheetUrl: compressed,
        lastModified: Date.now(),
      }));
      setTweakInput('');
      setStatusMessage(
        res.warning || 'Turnaround sheet updated. Use Undo Tweak anytime to revert.'
      );
    } catch (e: any) {
      setError(e?.message || 'Failed to tweak turnaround sheet.');
    } finally {
      setIsTweakingSheet(false);
    }
  };

  const handleUndoTweak = () => {
    if (!draft.previousTurnaroundSheetUrl) return;
    setDraft((prev) => ({
      ...prev,
      turnaroundSheetUrl: prev.previousTurnaroundSheetUrl,
      previousTurnaroundSheetUrl: undefined,
      lastModified: Date.now(),
    }));
    setStatusMessage('Reverted turnaround sheet to the previous version.');
  };

  const handleAddOutfit = () => {
    const next: CharacterOutfit = {
      id: makeId(),
      name: '',
      description: '',
    };
    updateField('outfits', [...draft.outfits, next]);
  };

  const handleUpdateOutfit = (
    id: string,
    updates: Partial<CharacterOutfit>
  ) => {
    updateField(
      'outfits',
      draft.outfits.map((o) => (o.id === id ? { ...o, ...updates } : o))
    );
  };

  const handleDeleteOutfit = (id: string) => {
    if (draft.outfits.length <= 1) return;
    updateField(
      'outfits',
      draft.outfits.filter((o) => o.id !== id)
    );
  };

  const handleSaveCharacter = (targetStatus?: 'draft' | 'locked') => {
    if (!draft.name.trim()) {
      setError('Please enter a character name before saving.');
      return;
    }
    const nextStatus = targetStatus || draft.status;
    if (nextStatus === 'locked' && !draft.turnaroundSheetUrl) {
      setError(
        'Generate a 3-view turnaround sheet before locking this character.'
      );
      return;
    }

    const cleanedOutfits = draft.outfits
      .map((o, idx) => ({
        id: o.id || makeId(),
        name: o.name.trim() || (idx === 0 ? 'Everyday' : `Outfit ${idx + 1}`),
        description: o.description.trim(),
      }))
      .filter((o, idx) => idx === 0 || o.name || o.description);

    onSave({
      ...draft,
      name: draft.name.trim(),
      role: draft.role.trim() || 'Main Character',
      seriesTag: draft.seriesTag?.trim() || '',
      lockedArtStylePrompt: resolvedArtStylePrompt,
      status: nextStatus,
      outfits: cleanedOutfits.length > 0 ? cleanedOutfits : draft.outfits,
      sourcePhotoData: photos[0] || undefined,
      sourcePhotos: photos,
      lastModified: Date.now(),
    });
  };

  const isBusy = isAnalyzingDNA || isGeneratingSheet || isTweakingSheet;
  const hasArtwork = Boolean(draft.turnaroundSheetUrl);
  const hasDescription = Boolean(photos.length || hasStructuredDNA(draft.visualDNA));
  const canOpenArtwork = Boolean(draft.name.trim());

  const navigateTo = (next: BuilderStep) => {
    setError(null);
    setStatusMessage(null);
    setStep(next);
    requestAnimationFrame(() => stepHeading.current?.focus());
  };

  // Editing an existing character opens ready to request artwork changes.
  useEffect(() => {
    if (!initialCharacter || step !== 'artwork' || !draft.turnaroundSheetUrl || isLocked) return;
    const frame = requestAnimationFrame(() => {
      const input = tweakInputRef.current;
      if (!input) return;
      input.focus({ preventScroll: true });
      const scroller = input.closest('.character-builder-content');
      const bounds = scroller?.getBoundingClientRect();
      const rect = input.getBoundingClientRect();
      if (scroller && bounds && (rect.bottom > bounds.bottom - 12 || rect.top < bounds.top)) {
        input.scrollIntoView({ block: 'nearest' });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [initialCharacter, step, draft.turnaroundSheetUrl, isLocked]);

  const unlockBanner = isLocked && (
    <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 flex items-center justify-between gap-3">
      <div className="text-xs text-slate-700">
        <span className="font-semibold text-slate-900">Character is locked.</span>{' '}
        Unlock to change the appearance or artwork.
      </div>
      <button
        type="button"
        onClick={() => updateField('status', 'draft')}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:border-blue-400 text-slate-700 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
      >
        <Unlock size={13} />
        Unlock
      </button>
    </div>
  );

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="character-builder-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      className="character-builder-dialog"
    >
      <div className="character-builder">
        {/* Top Bar */}
        <div className="character-builder-header">
          <div className="min-w-0">
            <h2 id="character-builder-title" className="character-builder-title">
              {initialCharacter ? `Edit ${draft.name || 'character'}` : 'New character'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="lore-icon-button"
            aria-label="Close character builder"
          >
            <X size={20} />
          </button>
        </div>

        {/* Step indicator */}
        <nav className="character-builder-steps" aria-label="Character creation progress">
          {BUILDER_STEPS.map(({ id, label }, index) => {
            const isCurrent = step === id;
            const isUnreachable = id === 'artwork' && !canOpenArtwork;
            return (
              <button
                key={id}
                type="button"
                aria-current={isCurrent ? 'step' : undefined}
                disabled={isCurrent || isBusy || (!isCurrent && isUnreachable)}
                onClick={() => navigateTo(id)}
              >
                <span className="character-builder-step-index" aria-hidden="true">
                  {index + 1}
                </span>
                {label}
              </button>
            );
          })}
        </nav>

        {/* Notifications */}
        {error && (
          <div role="alert" className="bg-red-50 border-b border-red-200 px-5 py-3 flex items-center justify-between gap-3 text-xs sm:text-sm text-red-800 shrink-0">
            <div className="flex items-center gap-2">
              <AlertTriangle size={16} className="text-red-600 shrink-0" />
              <span className="font-medium">{error}</span>
            </div>
            <button
              type="button"
              onClick={() => setError(null)}
              className="text-red-600 hover:text-red-900 font-semibold text-xs whitespace-nowrap"
            >
              Dismiss
            </button>
          </div>
        )}

        {statusMessage && !error && (
          <div role="status" className="bg-emerald-50 border-b border-emerald-200 px-5 py-2.5 flex items-center justify-between gap-3 text-xs sm:text-sm text-emerald-900 shrink-0">
            <div className="flex items-center gap-2">
              <Check size={15} className="text-emerald-600 shrink-0" />
              <span className="font-medium">{statusMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setStatusMessage(null)}
              className="text-emerald-700 hover:text-emerald-950 text-xs font-semibold"
            >
              Dismiss
            </button>
          </div>
        )}

        <div className="character-builder-content" key={step}>
          {step === 'style' && (
          <section className="character-builder-step" aria-labelledby="character-style-heading">
            <h3 id="character-style-heading" tabIndex={-1} ref={stepHeading}>Choose an art style</h3>
            <p className="character-builder-help">
              Every illustration — the character sheet and every scene they appear in — is painted in this style. You can change it anytime.
            </p>
            {unlockBanner}
            <div className="character-builder-styles" role="group" aria-label="Art style">
              {CHILDRENS_ART_STYLE_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={preset.id === 'custom' ? 'character-builder-style character-builder-style-custom' : 'character-builder-style'}
                  aria-pressed={draft.lockedArtStyle === preset.id}
                  disabled={isLocked}
                  onClick={() => handleArtStyleChange(preset.id)}
                >
                  {preset.id === 'custom' ? (
                    <span className="character-builder-style-icon" aria-hidden="true"><Palette size={22} /></span>
                  ) : <ArtStylePreview preset={preset.id} />}
                  <span className="character-builder-style-copy">
                    <strong>{preset.label}</strong>
                    <small>{preset.shortDescription}</small>
                  </span>
                </button>
              ))}
            </div>
            {draft.lockedArtStyle === 'custom' ? (
              <div>
                <label htmlFor="character-builder-custom-style">Custom style prompt</label>
                <textarea
                  id="character-builder-custom-style"
                  value={resolvedArtStylePrompt}
                  disabled={isLocked}
                  onChange={(e) => handleStylePromptChange(e.target.value)}
                  rows={4}
                  placeholder="Describe the illustration style: medium, linework, lighting, and mood."
                  className="w-full p-3 bg-white border border-slate-200 rounded-xl text-xs text-slate-800 leading-relaxed focus:ring-2 focus:ring-blue-400 outline-none disabled:bg-slate-50"
                />
                <p className="character-builder-help">Describe the medium, linework, lighting, and mood you want.</p>
              </div>
            ) : (
              <details className="character-builder-option">
                <summary>Fine-tune style prompt</summary>
                <div className="character-builder-option-body">
                  <textarea
                    aria-label="Style prompt"
                    value={resolvedArtStylePrompt}
                    disabled={isLocked}
                    onChange={(e) => handleStylePromptChange(e.target.value)}
                    rows={4}
                    className="w-full p-3 bg-white border border-slate-200 rounded-xl text-xs text-slate-800 leading-relaxed focus:ring-2 focus:ring-blue-400 outline-none disabled:bg-slate-50"
                  />
                </div>
              </details>
            )}
          </section>
          )}

          {step === 'details' && (
          <section className="character-builder-step" aria-labelledby="character-details-heading">
            <h3 id="character-details-heading" tabIndex={-1} ref={stepHeading}>Describe your character</h3>
            {unlockBanner}
            <div className="character-builder-style-summary">
              <span className="character-builder-style-summary-label">
                Art style
                <strong>{styleLabel}</strong>
              </span>
              <button
                type="button"
                className="character-builder-link"
                disabled={isBusy}
                onClick={() => navigateTo('style')}
              >
                Change
              </button>
            </div>
            <div>
              <label htmlFor="character-builder-name">Name</label>
              <input
                id="character-builder-name" type="text"
                value={draft.name}
                disabled={isLocked}
                onChange={(e) => updateField('name', e.target.value)}
                placeholder="e.g., Milo the Pup"
                className="w-full min-h-11 px-3 bg-white border border-slate-200 rounded-lg text-sm font-medium text-slate-900 focus:ring-2 focus:ring-blue-400 focus:border-blue-400 outline-none disabled:bg-slate-50 disabled:text-slate-500"
              />
            </div>
            <div className="character-builder-description">
              <label htmlFor="character-builder-description">What do they look like?</label>
              <textarea id="character-builder-description"
                value={description}
                disabled={isLocked}
                onChange={(e) => updateDNA('faceAndFeatures', e.target.value)}
                rows={3}
                placeholder="A small brown dog with floppy ears and a red scarf."
                className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 focus:bg-white focus:ring-2 focus:ring-blue-400 outline-none disabled:opacity-60"
              />
            </div>
            <div className="character-builder-photos-block">
              <span className="character-builder-field-label">Reference photos (optional)</span>
              <p className="character-builder-help">
                Add 1–3 photos of a pet or person — their exact colors and markings carry into the artwork. Skip this if you are inventing a character.
              </p>
              <div className="character-builder-photos">
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  disabled={isLocked || isBusy || photos.length >= 3}
                  className="inline-flex items-center gap-1.5 min-h-11 px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold transition-colors disabled:opacity-45 whitespace-nowrap shrink-0"
                >
                  <Camera size={14} />
                  Add photos{photos.length ? ` (${photos.length}/3)` : ''}
                </button>
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={handlePhotoUpload}
                />
                {photos.length > 0 && (
                  <div className="flex flex-wrap items-center gap-3">
                    {photos.map((photo, idx) => (
                      <div
                        key={idx}
                        className="relative w-20 h-20 rounded-lg overflow-hidden border border-slate-200 bg-slate-50 shrink-0"
                      >
                        <img
                          src={toDataUri(photo)}
                          alt={`Uploaded reference ${idx + 1}`}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                        {!isLocked && (
                          <button
                            type="button"
                            onClick={() => handleRemovePhoto(idx)}
                            className="absolute top-1 right-1 p-1 bg-white/90 hover:bg-red-50 text-slate-600 hover:text-red-600 rounded shadow-xs"
                            aria-label={`Remove photo ${idx + 1}`}
                          >
                            <X size={11} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
            <details className="character-builder-option character-builder-advanced">
              <summary>More character options</summary>
            <details className="character-builder-option" name="character-options">
              <summary>Role and series</summary>
              <div className="character-builder-option-body">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1" htmlFor="character-builder-role">
                    Role
                  </label>
                  <input
                    id="character-builder-role"
                    type="text"
                    value={draft.role}
                    disabled={isLocked}
                    onChange={(e) => updateField('role', e.target.value)}
                    placeholder="Main Character, Sidekick..."
                    className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-blue-400 focus:border-blue-400 outline-none disabled:bg-slate-50 disabled:text-slate-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1" htmlFor="character-builder-series-tag">
                    Series Tag (Optional)
                  </label>
                  <input
                    id="character-builder-series-tag"
                    type="text"
                    value={draft.seriesTag || ''}
                    disabled={isLocked}
                    onChange={(e) => updateField('seriesTag', e.target.value)}
                    placeholder="e.g., Sunny Meadow"
                    className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-blue-400 focus:border-blue-400 outline-none disabled:bg-slate-50 disabled:text-slate-500"
                  />
                </div>
              </div>
              </div>
            </details>
            <details className="character-builder-option" name="character-options">
              <summary>Appearance details</summary>
              <div className="character-builder-option-body">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Build &amp; Scale (for multi-character scenes)
                  </label>
                  <textarea
                    value={draft.visualDNA.buildAndScale}
                    disabled={isLocked}
                    onChange={(e) => updateDNA('buildAndScale', e.target.value)}
                    rows={2}
                    placeholder="e.g., Small compact puppy, 14 inches tall, short legs, round belly"
                    className="w-full p-2.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 leading-relaxed focus:ring-2 focus:ring-blue-400 outline-none disabled:bg-slate-50"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Exact Markings (Left / Right Specific)
                  </label>
                  <textarea
                    value={draft.visualDNA.exactMarkings}
                    disabled={isLocked}
                    onChange={(e) => updateDNA('exactMarkings', e.target.value)}
                    rows={2}
                    placeholder="e.g., Cinnamon brown patch over LEFT eye only, white chest blaze, white sock on RIGHT front paw"
                    className="w-full p-2.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 leading-relaxed focus:ring-2 focus:ring-blue-400 outline-none disabled:bg-slate-50"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Exact Colors
                  </label>
                  <textarea
                    value={draft.visualDNA.colors}
                    disabled={isLocked}
                    onChange={(e) => updateDNA('colors', e.target.value)}
                    rows={2}
                    placeholder="e.g., Warm honey-gold fur, cream muzzle, espresso brown nose, crimson red collar"
                    className="w-full p-2.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 leading-relaxed focus:ring-2 focus:ring-blue-400 outline-none disabled:bg-slate-50"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Signature Details &amp; Accessories
                </label>
                <input
                  type="text"
                  value={draft.visualDNA.signatureDetails}
                  disabled={isLocked}
                  onChange={(e) => updateDNA('signatureDetails', e.target.value)}
                  placeholder="e.g., Brass star tag on collar, tiny tuft of fur sticking up on top of head"
                  className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:ring-2 focus:ring-blue-400 outline-none disabled:bg-slate-50"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Never-Change Continuity Rules
                </label>
                <textarea
                  value={draft.visualDNA.neverChangeRules}
                  disabled={isLocked}
                  onChange={(e) => updateDNA('neverChangeRules', e.target.value)}
                  rows={2}
                  placeholder="e.g., LEFT eye always has the brown patch (never mirror to right); ears stay half-flopped; tail always curls upward"
                  className="w-full p-2.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 leading-relaxed focus:ring-2 focus:ring-blue-400 outline-none disabled:bg-slate-50"
                />
              </div>
              <div className="flex items-center justify-end">
                <button
                  type="button"
                  onClick={handleAutoFillDNA}
                  disabled={
                    isLocked || isBusy || (!description.trim() && photos.length === 0)
                  }
                  className="editor-tool-button"
                >
                  {isAnalyzingDNA ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Sparkles size={14} />
                  )}
                  {isAnalyzingDNA
                    ? 'Suggesting details…'
                    : 'Suggest appearance details'}
                </button>
              </div>
              </div>
            </details>
            <details className="character-builder-option" name="character-options">
              <summary>Outfits</summary>
              <div className="character-builder-option-body">
                {!isLocked && (
                  <button
                    type="button"
                    onClick={handleAddOutfit}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold transition-colors whitespace-nowrap"
                  >
                    <Plus size={13} />
                    Add outfit
                  </button>
                )}
              <div className="space-y-2.5">
                {draft.outfits.map((outfit, idx) => (
                  <div
                    key={outfit.id}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center"
                  >
                    <input
                      type="text"
                      value={outfit.name}
                      disabled={isLocked}
                      onChange={(e) =>
                        handleUpdateOutfit(outfit.id, { name: e.target.value })
                      }
                      placeholder={idx === 0 ? 'Everyday' : 'e.g., Pajamas'}
                      className="sm:col-span-4 min-h-11 px-3 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-blue-400 outline-none disabled:bg-slate-50"
                    />
                    <div className="sm:col-span-8 flex items-center gap-2">
                      <input
                        type="text"
                        value={outfit.description}
                        disabled={isLocked}
                        onChange={(e) =>
                          handleUpdateOutfit(outfit.id, {
                            description: e.target.value,
                          })
                        }
                        placeholder="Describe exact clothing, colors, collar, shoes, or hat..."
                        className="flex-1 min-w-0 min-h-11 px-3 bg-white border border-slate-200 rounded-lg text-xs text-slate-700 focus:ring-2 focus:ring-blue-400 outline-none disabled:bg-slate-50"
                      />
                      {!isLocked && draft.outfits.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleDeleteOutfit(outfit.id)}
                          className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors shrink-0"
                          aria-label={`Remove outfit ${outfit.name}`}
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              </div>
            </details>
            </details>
          </section>
          )}

          {step === 'artwork' && (
          <section className="character-builder-step" aria-labelledby="character-artwork-heading">
            <h3 id="character-artwork-heading" tabIndex={-1} ref={stepHeading}>
              {hasArtwork ? 'Refine character artwork' : 'Create character artwork'}
            </h3>
            {unlockBanner}
            {hasArtwork || isGeneratingSheet ? (
            <div className="character-builder-artwork-preview w-full aspect-video rounded-xl bg-white border border-slate-200 overflow-hidden relative flex items-center justify-center shadow-xs">
              {draft.turnaroundSheetUrl ? (
                <img
                  src={toDataUri(draft.turnaroundSheetUrl)}
                  alt={`${draft.name || 'Character'} 3-view turnaround sheet`}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain bg-white"
                />
              ) : (
                <div className="text-center p-6 text-slate-400 space-y-2">
                  <ImageIcon size={32} className="mx-auto opacity-50" />
                  <p className="text-xs font-semibold text-slate-600">
                    No 3-View Turnaround Sheet Yet
                  </p>
                  <p className="text-[11px] text-slate-400 max-w-xs mx-auto">
                    Generate a clean Front · 3/4 · Back model sheet in your locked art style.
                  </p>
                </div>
              )}

              {(isGeneratingSheet || isTweakingSheet) && (
                <div className="absolute inset-0 bg-white/85 backdrop-blur-xs flex flex-col items-center justify-center text-blue-700 p-4 text-center">
                  <Loader2 size={28} className="animate-spin mb-2" />
                  <span className="text-xs font-semibold">
                    {isTweakingSheet
                      ? 'Applying changes…'
                      : 'Generating artwork…'}
                  </span>
                </div>
              )}
            </div>
            ) : (
              <p className="character-builder-help">{hasDescription ? "Generate a reference sheet showing the character from three angles." : "Go to the Character step and add a description or reference photo to generate artwork."}</p>
            )}
            {hasArtwork && !isLocked && (
            <section className="character-builder-refine" aria-label="Request artwork changes">
              <div className="character-builder-refine-heading">
                <label htmlFor="character-artwork-tweak">Request a change</label>
                {draft.previousTurnaroundSheetUrl && (
                  <button
                    type="button"
                    onClick={handleUndoTweak}
                    disabled={isBusy}
                    className="character-builder-refine-undo"
                  >
                    <RotateCcw size={12} aria-hidden="true" />
                    Undo last change
                  </button>
                )}
              </div>
              <div className="character-builder-refine-row">
                <input
                  id="character-artwork-tweak"
                  ref={tweakInputRef}
                  type="text"
                  value={tweakInput}
                  disabled={isBusy}
                  onChange={(e) => setTweakInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !isBusy && tweakInput.trim()) {
                      e.preventDefault();
                      handleTweakSheet();
                    }
                  }}
                  placeholder="e.g., make ears floppier, add a red collar"
                />
                <button
                  type="button"
                  onClick={handleTweakSheet}
                  disabled={isBusy || !tweakInput.trim()}
                  className="character-builder-refine-send"
                >
                  {isTweakingSheet ? 'Applying…' : 'Apply change'}
                </button>
              </div>
              <p className="character-builder-help">
                Lore refines this sheet with your change and keeps the pose, style, and three-view layout the same.
              </p>
              <button
                type="button"
                onClick={handleGenerateTurnaround}
                disabled={isBusy}
                className="character-builder-refine-regenerate"
              >
                {isGeneratingSheet ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} aria-hidden="true" />}
                Regenerate artwork
              </button>
            </section>
            )}
          </section>
          )}
        </div>
        <footer className="character-builder-footer">
          {step === 'details' && <button type="button" className="character-builder-link" disabled={isBusy} onClick={() => navigateTo('style')}>Back</button>}
          {step === 'artwork' && <button type="button" className="character-builder-link" disabled={isBusy} onClick={() => navigateTo('details')}>Back</button>}
          {!isLocked && draft.name.trim() && <button type="button" className="character-builder-link" disabled={isBusy} onClick={() => handleSaveCharacter('draft')}>Save draft</button>}
          {step === 'style' ? (
            <button type="button" className="editor-primary" disabled={isBusy} onClick={() => navigateTo('details')}>Continue</button>
          ) : step === 'details' ? (
            <button type="button" className="editor-primary" disabled={isBusy || !draft.name.trim()} onClick={() => navigateTo('artwork')}>Continue to artwork</button>
          ) : isLocked || hasArtwork ? (
            <button type="button" className="editor-primary" disabled={isBusy} onClick={() => handleSaveCharacter('locked')}>
              {isLocked ? 'Save changes' : 'Save and lock'}
            </button>
          ) : (
            <button type="button" className="editor-primary" disabled={isBusy || !hasDescription} onClick={handleGenerateTurnaround}>
              {isGeneratingSheet ? 'Generating artwork…' : 'Generate artwork'}
            </button>
          )}
        </footer>
      </div>
    </dialog>
  );
};
