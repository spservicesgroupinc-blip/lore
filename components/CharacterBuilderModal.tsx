import React, { useRef, useState } from 'react';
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
  Lock,
  Plus,
  RotateCcw,
  Shirt,
  Sparkles,
  Trash2,
  Unlock,
  Wand2,
  X,
} from 'lucide-react';
import { useModalDialog } from '../hooks/useModalDialog';

interface CharacterBuilderModalProps {
  initialCharacter?: VaultCharacter | null;
  onSave: (character: VaultCharacter) => void;
  onClose: () => void;
}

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

  const [quickPrompt, setQuickPrompt] = useState('');
  const [tweakInput, setTweakInput] = useState('');
  const [isAnalyzingDNA, setIsAnalyzingDNA] = useState(false);
  const [isGeneratingSheet, setIsGeneratingSheet] = useState(false);
  const [isTweakingSheet, setIsTweakingSheet] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  const isLocked = draft.status === 'locked';
  const photos = draft.sourcePhotos || [];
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
    if (!quickPrompt.trim() && photos.length === 0) {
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
        description: quickPrompt.trim(),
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
      setStatusMessage(
        'Visual DNA and outfits auto-filled. Review or edit any detail before generating the 3-view sheet.'
      );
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
    if (!hasStructuredDNA(draft.visualDNA) && photos.length === 0 && !quickPrompt.trim()) {
      setError(
        'Fill in Visual DNA details (or click Auto-Fill Visual DNA) before generating the 3-view turnaround sheet.'
      );
      return;
    }

    setIsGeneratingSheet(true);
    setError(null);
    setStatusMessage(null);

    try {
      const effectiveDraft: VaultCharacter =
        !hasStructuredDNA(draft.visualDNA) && quickPrompt.trim()
          ? {
              ...draft,
              visualDNA: {
                ...draft.visualDNA,
                faceAndFeatures: quickPrompt.trim(),
              },
            }
          : draft;

      const prompt = composeTurnaroundSheetPrompt(
        effectiveDraft,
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
      setStatusMessage(
        res.warning || 'Master 3-view turnaround sheet generated.'
      );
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

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="character-builder-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      className="fixed inset-0 m-auto w-full max-w-6xl max-h-none bg-transparent p-0 backdrop:bg-slate-900/60 sm:w-[calc(100%-2rem)]"
    >
      <div className="bg-white w-full max-w-6xl h-[100dvh] sm:h-[92dvh] rounded-none sm:rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        {/* Top Bar */}
        <div className="bg-blue-950 text-white px-5 py-4 flex items-center justify-between gap-4 shrink-0 pt-safe">
          <div className="min-w-0">
            <h2 id="character-builder-title" className="font-serif text-lg sm:text-xl font-bold truncate">
              {initialCharacter ? `Edit ${draft.name || 'character'}` : 'New character'}
            </h2>
            <p className="text-xs text-blue-200 mt-0.5">
              Save a character to reuse in your picture books.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center p-2 text-blue-200 hover:text-white hover:bg-white/10 rounded-lg transition-colors shrink-0"
            aria-label="Close character builder"
          >
            <X size={20} />
          </button>
        </div>

        {/* Notifications */}
        {error && (
          <div className="bg-red-50 border-b border-red-200 px-5 py-3 flex items-center justify-between gap-3 text-xs sm:text-sm text-red-800 shrink-0">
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
          <div className="bg-emerald-50 border-b border-emerald-200 px-5 py-2.5 flex items-center justify-between gap-3 text-xs sm:text-sm text-emerald-900 shrink-0">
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

        {/* Two-Column Builder Workspace */}
        <div className="flex-1 min-h-0 overflow-y-auto scroll-touch grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
          {/* Left Column: Identity, Photos/Text Intake, Visual DNA, Outfits */}
          <div className="lg:col-span-7 p-5 sm:p-6 space-y-6 bg-white">
            {/* Locked Notice */}
            {isLocked && (
              <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 flex items-center justify-between gap-3">
                <div className="text-xs text-slate-700">
                  <span className="font-semibold text-slate-900">Character is locked.</span>{' '}
                  Unlock if you want to revise Visual DNA or regenerate the turnaround sheet.
                </div>
                <button
                  type="button"
                  onClick={() => updateField('status', 'draft')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:border-blue-400 text-slate-700 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
                >
                  <Unlock size={13} />
                  Unlock to Edit
                </button>
              </div>
            )}

            {/* 1. Identity & Locked Art Style */}
            <section className="space-y-4">
              <h3 className="text-sm font-semibold text-slate-900">
                1. Identity &amp; Locked Art Style
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Character Name
                  </label>
                  <input
                    type="text"
                    value={draft.name}
                    disabled={isLocked}
                    onChange={(e) => updateField('name', e.target.value)}
                    placeholder="e.g., Milo the Pup"
                    className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm font-medium text-slate-900 focus:ring-2 focus:ring-blue-400 focus:border-blue-400 outline-none disabled:bg-slate-50 disabled:text-slate-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Role
                  </label>
                  <input
                    type="text"
                    value={draft.role}
                    disabled={isLocked}
                    onChange={(e) => updateField('role', e.target.value)}
                    placeholder="Main Character, Sidekick..."
                    className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-blue-400 focus:border-blue-400 outline-none disabled:bg-slate-50 disabled:text-slate-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Series Tag (Optional)
                  </label>
                  <input
                    type="text"
                    value={draft.seriesTag || ''}
                    disabled={isLocked}
                    onChange={(e) => updateField('seriesTag', e.target.value)}
                    placeholder="e.g., Sunny Meadow"
                    className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-blue-400 focus:border-blue-400 outline-none disabled:bg-slate-50 disabled:text-slate-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Locked Art Style
                  </label>
                  <select
                    value={draft.lockedArtStyle}
                    disabled={isLocked}
                    onChange={(e) =>
                      handleArtStyleChange(e.target.value as ChildrensArtStylePreset)
                    }
                    className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm font-medium text-slate-800 focus:ring-2 focus:ring-blue-400 outline-none disabled:bg-slate-50 disabled:text-slate-500"
                  >
                    {CHILDRENS_ART_STYLE_PRESETS.map((preset) => (
                      <option key={preset.id} value={preset.id}>
                        {preset.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Style Prompt Direction
                  </label>
                  <input
                    type="text"
                    value={resolvedArtStylePrompt}
                    disabled={isLocked}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        lockedArtStylePrompt: e.target.value,
                        lockedArtStyle:
                          CHILDRENS_ART_STYLE_PRESETS.find(
                            (p) => p.defaultPrompt === e.target.value
                          )?.id || 'custom',
                        lastModified: Date.now(),
                      }))
                    }
                    className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-xs text-slate-700 focus:ring-2 focus:ring-blue-400 outline-none disabled:bg-slate-50 disabled:text-slate-500"
                  />
                </div>
              </div>
            </section>

            {/* 2. Quick Start: Text Description or 1–3 Real Photos */}
            <section className="pt-5 border-t border-slate-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    2. Build from Text or 1–3 Real Photos
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Upload 1–3 photos of a real pet or person and/or describe your character. Vision AI extracts exact left/right markings and proportions.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  disabled={isLocked || isBusy || photos.length >= 3}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold transition-colors disabled:opacity-45 whitespace-nowrap shrink-0"
                >
                  <Camera size={14} />
                  Add Photos ({photos.length}/3)
                </button>
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={handlePhotoUpload}
                />
              </div>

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

              <textarea
                value={quickPrompt}
                disabled={isLocked}
                onChange={(e) => setQuickPrompt(e.target.value)}
                rows={2}
                placeholder="Optional text description: e.g., Cheerful 5-year-old girl with curly chestnut pigtails, gap-tooth smile, round gold glasses, and yellow rain boots..."
                className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 focus:bg-white focus:ring-2 focus:ring-blue-400 outline-none disabled:opacity-60"
              />

              <div className="flex items-center justify-end">
                <button
                  type="button"
                  onClick={handleAutoFillDNA}
                  disabled={
                    isLocked || isBusy || (!quickPrompt.trim() && photos.length === 0)
                  }
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors disabled:opacity-45 whitespace-nowrap"
                >
                  {isAnalyzingDNA ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Sparkles size={14} />
                  )}
                  {isAnalyzingDNA
                    ? 'Analyzing Visual DNA...'
                    : 'Auto-Fill Visual DNA with AI'}
                </button>
              </div>
            </section>

            {/* 3. Structured Visual DNA (All Fields Editable) */}
            <section className="pt-5 border-t border-slate-200 space-y-3.5">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  3. Structured Visual DNA
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Every field is editable and injected into every cover and book page prompt.
                </p>
              </div>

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
                    Face &amp; Features
                  </label>
                  <textarea
                    value={draft.visualDNA.faceAndFeatures}
                    disabled={isLocked}
                    onChange={(e) => updateDNA('faceAndFeatures', e.target.value)}
                    rows={2}
                    placeholder="e.g., Big warm amber eyes, button nose, half-flopped velvety ears, joyful smile"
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
            </section>

            {/* 4. Outfits Wardrobe */}
            <section className="pt-5 border-t border-slate-200 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                    <Shirt size={15} className="text-blue-600" />
                    4. Outfits Wardrobe
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Pick a default outfit per book, or override on individual storyboard pages.
                  </p>
                </div>
                {!isLocked && (
                  <button
                    type="button"
                    onClick={handleAddOutfit}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold transition-colors whitespace-nowrap"
                  >
                    <Plus size={13} />
                    Add Outfit
                  </button>
                )}
              </div>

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
                      className="sm:col-span-4 h-9 px-3 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-blue-400 outline-none disabled:bg-slate-50"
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
                        className="flex-1 h-9 px-3 bg-white border border-slate-200 rounded-lg text-xs text-slate-700 focus:ring-2 focus:ring-blue-400 outline-none disabled:bg-slate-50"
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
            </section>
          </div>

          {/* Right Column: Master 3-View Turnaround Sheet Studio */}
          <div className="lg:col-span-5 p-5 sm:p-6 bg-slate-50 flex flex-col space-y-5">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Master 3-View Turnaround Sheet
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Front, 3/4, and Back full-body views on plain white background with zero text. Passed as ground truth to every book page.
              </p>
            </div>

            {/* Turnaround Sheet Canvas */}
            <div className="w-full aspect-video rounded-xl bg-white border border-slate-200 overflow-hidden relative flex items-center justify-center shadow-xs">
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
                    Auto-fill Visual DNA on the left, then generate a clean Front · 3/4 · Back model sheet in your locked art style.
                  </p>
                </div>
              )}

              {(isGeneratingSheet || isTweakingSheet) && (
                <div className="absolute inset-0 bg-white/85 backdrop-blur-xs flex flex-col items-center justify-center text-blue-700 p-4 text-center">
                  <Loader2 size={28} className="animate-spin mb-2" />
                  <span className="text-xs font-semibold">
                    {isTweakingSheet
                      ? 'Applying targeted tweak to 3-view sheet...'
                      : 'Illustrating Front · 3/4 · Back turnaround sheet...'}
                  </span>
                </div>
              )}
            </div>

            {/* Generate / Regenerate Button */}
            <button
              type="button"
              onClick={handleGenerateTurnaround}
              disabled={isLocked || isBusy}
              className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-45 shadow-xs"
            >
              {isGeneratingSheet ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                <Wand2 size={16} />
              )}
              {draft.turnaroundSheetUrl
                ? 'Regenerate 3-View Sheet'
                : 'Generate 3-View Sheet'}
            </button>

            {/* Lightweight Tweak Sheet Control + 1-Step Undo */}
            {draft.turnaroundSheetUrl && (
              <div className="pt-4 border-t border-slate-200 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-700">
                    Tweak Sheet (Image-to-Image Edit)
                  </label>
                  {draft.previousTurnaroundSheetUrl && !isLocked && (
                    <button
                      type="button"
                      onClick={handleUndoTweak}
                      disabled={isBusy}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-blue-700 transition-colors disabled:opacity-45"
                    >
                      <RotateCcw size={12} />
                      Undo Tweak
                    </button>
                  )}
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={tweakInput}
                    disabled={isLocked || isBusy}
                    onChange={(e) => setTweakInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !isLocked && !isBusy && tweakInput.trim()) {
                        e.preventDefault();
                        handleTweakSheet();
                      }
                    }}
                    placeholder="e.g., make ears floppier, red collar"
                    className="flex-1 h-10 px-3 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:ring-2 focus:ring-blue-400 outline-none disabled:bg-slate-100"
                  />
                  <button
                    type="button"
                    onClick={handleTweakSheet}
                    disabled={isLocked || isBusy || !tweakInput.trim()}
                    className="px-3.5 h-10 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors disabled:opacity-45 whitespace-nowrap shrink-0"
                  >
                    {isTweakingSheet ? 'Tweaking...' : 'Tweak Sheet'}
                  </button>
                </div>
                <p className="text-[11px] text-slate-500">
                  Edits your current turnaround sheet directly while preserving Front, 3/4, and Back poses.
                </p>
              </div>
            )}

            {/* Quick Status Readout */}
            <div className="mt-auto pt-4 border-t border-slate-200 text-xs text-slate-500 space-y-1">
              <div className="flex items-center justify-between">
                <span>Status</span>
                <span className="font-semibold text-slate-900">
                  {isLocked ? 'Locked for Series Reuse' : 'Draft'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>Art Style</span>
                <span className="font-medium text-slate-700">
                  {CHILDRENS_ART_STYLE_PRESETS.find((p) => p.id === draft.lockedArtStyle)?.label ||
                    draft.lockedArtStyle}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>Outfits Saved</span>
                <span className="font-mono tabular-nums font-medium text-slate-700">
                  {draft.outfits.length}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Modal Footer Actions */}
        <div className="px-5 py-3.5 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors"
          >
            Cancel
          </button>

          <div className="flex items-center gap-2.5">
            {!isLocked && (
              <button
                type="button"
                onClick={() => handleSaveCharacter('draft')}
                disabled={isBusy}
                className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-sm font-semibold transition-colors disabled:opacity-45 whitespace-nowrap"
              >
                Save Draft
              </button>
            )}

            {isLocked ? (
              <button
                type="button"
                onClick={() => handleSaveCharacter('locked')}
                disabled={isBusy}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-blue-950 hover:bg-blue-900 text-white text-sm font-semibold transition-colors disabled:opacity-45 whitespace-nowrap"
              >
                <Check size={15} />
                Save Changes
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleSaveCharacter('locked')}
                disabled={isBusy || !draft.turnaroundSheetUrl}
                title={
                  draft.turnaroundSheetUrl
                    ? 'Lock character for consistent reuse across books'
                    : 'Generate a 3-view turnaround sheet first to lock this character'
                }
                className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-blue-950 hover:bg-blue-900 text-white text-sm font-semibold transition-colors disabled:opacity-45 whitespace-nowrap"
              >
                <Lock size={14} />
                Lock Character
              </button>
            )}
          </div>
        </div>
      </div>
    </dialog>
  );
};
