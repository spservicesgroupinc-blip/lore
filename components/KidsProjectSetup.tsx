import React, { useMemo, useRef, useState } from 'react';
import {
  BookProject,
  CharacterBibleEntry,
  ChildrensArtStylePreset,
  ChildrensConfig,
  VaultCharacter,
} from '../types';
import { EditorOptions } from './EditorChrome';
import { SourceInput } from './SourceInput';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import {
  CHILDRENS_AGE_GROUPS,
  CHILDRENS_ART_STYLE_PRESETS,
  CHILDRENS_PAGE_COUNTS,
  CHILDRENS_STORY_STYLES,
  CHILDRENS_TRIM_SIZES,
  composeCharacterSheetPrompt,
  compressImageBase64,
  getArtStyleDefaultPrompt,
  getTrimSpec,
  toDataUri,
} from '../services/kidsPresets';
import {
  buildVisualDescriptorFromDNA,
  getCharacterSheetImage,
  hasStructuredDNA,
  promoteBookCharacterToVault,
  snapshotVaultCharacterToBook,
} from '../services/characterVault';
import {
  describeCharacterFromPhoto,
  extractCharactersFromNotes,
  generateImageWithMeta,
} from '../services/ai';
import {
  ArrowRight,
  BookmarkPlus,
  BookOpen,
  Camera,
  Check,
  Feather,
  Image as ImageIcon,
  Loader2,
  Lock,
  Palette,
  Plus,
  Ruler,
  Shirt,
  Sparkles,
  Settings2,
  Trash2,
  Unlock,
  User as UserIcon,
  Users,
  Wand2,
  X,
} from 'lucide-react';

interface KidsProjectSetupProps {
  project: BookProject;
  config: ChildrensConfig;
  characterBible: CharacterBibleEntry[];
  vaultCharacters?: VaultCharacter[];
  onSaveVaultCharacter?: (character: VaultCharacter) => void;
  onUpdateProject: (updates: Partial<BookProject>) => void;
  onUpdateConfig: (updates: Partial<ChildrensConfig>) => void;
  onUpdateCharacterBible: (characters: CharacterBibleEntry[]) => void;
  onAuthorNameChange: (name: string) => void;
  accountAuthorName?: string;
  preferredLayoutMode: 'facing' | 'full-bleed';
  onPreferredLayoutModeChange: (mode: 'facing' | 'full-bleed') => void;
  onGenerateStoryboard: () => void;
  isGeneratingStoryboard: boolean;
  onError: (msg: string | null) => void;
}

const generateId = () => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
};

export const KidsProjectSetup: React.FC<KidsProjectSetupProps> = ({
  project,
  config,
  characterBible,
  vaultCharacters = [],
  onSaveVaultCharacter,
  onUpdateProject,
  onUpdateConfig,
  onUpdateCharacterBible,
  onAuthorNameChange,
  accountAuthorName = '',
  preferredLayoutMode,
  onPreferredLayoutModeChange,
  onGenerateStoryboard,
  isGeneratingStoryboard,
  onError,
}) => {
  const [isExtractingChars, setIsExtractingChars] = useState(false);
  const [showCustomization, setShowCustomization] = useState(false);
  const [generatingSheetId, setGeneratingSheetId] = useState<string | null>(null);
  const [sheetStatusLabel, setSheetStatusLabel] = useState<string>('Drawing...');
  const [showVaultPicker, setShowVaultPicker] = useState(false);
  useBodyScrollLock(showVaultPicker);
  const [pickerOutfitMap, setPickerOutfitMap] = useState<Record<string, string>>({});
  const [savedToVaultNoticeId, setSavedToVaultNoticeId] = useState<string | null>(null);
  const uploadInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const newPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const characterBibleRef = useRef<CharacterBibleEntry[]>(characterBible);
  characterBibleRef.current = characterBible;

  const sortedVaultCharacters = useMemo(() => {
    return [...vaultCharacters].sort((a, b) => {
      if (a.status === 'locked' && b.status !== 'locked') return -1;
      if (a.status !== 'locked' && b.status === 'locked') return 1;
      return (b.lastModified || 0) - (a.lastModified || 0);
    });
  }, [vaultCharacters]);

  const trimSpec = getTrimSpec(config.trimSize);
  const storySlots = Math.max(2, config.targetPageCount - 4);
  const expectedEntries =
    preferredLayoutMode === 'facing'
      ? Math.max(2, Math.floor(storySlots / 2))
      : storySlots;
  const ageGroup = CHILDRENS_AGE_GROUPS.find(({ id }) => id === config.ageGroup);
  const storyStyle = CHILDRENS_STORY_STYLES.find(({ id }) => id === config.storyStyle);
  const artStyle = CHILDRENS_ART_STYLE_PRESETS.find(({ id }) => id === config.artStylePreset);

  const commitCharacterBible = (next: CharacterBibleEntry[]) => {
    characterBibleRef.current = next;
    onUpdateCharacterBible(next);
  };

  const handleAddCharacter = () => {
    const newChar: CharacterBibleEntry = {
      id: generateId(),
      name: '',
      role: 'Main Character',
      visualDescriptor: '',
    };
    commitCharacterBible([...characterBibleRef.current, newChar]);
  };

  const handleUpdateCharacter = (
    id: string,
    updates: Partial<CharacterBibleEntry>
  ) => {
    commitCharacterBible(
      characterBibleRef.current.map((c) =>
        c.id === id ? { ...c, ...updates } : c
      )
    );
  };

  const handleDeleteCharacter = (id: string) => {
    commitCharacterBible(characterBibleRef.current.filter((c) => c.id !== id));
  };

  const handleAddFromVault = (vaultChar: VaultCharacter) => {
    const selectedOutfitId =
      pickerOutfitMap[vaultChar.id] || vaultChar.outfits?.[0]?.id;
    const snapshot = snapshotVaultCharacterToBook(vaultChar, selectedOutfitId);
    commitCharacterBible([...characterBibleRef.current, snapshot]);
  };

  const handleSaveBookCharacterToVault = (char: CharacterBibleEntry) => {
    if (!onSaveVaultCharacter) return;
    if (!char.name.trim()) {
      onError('Please enter a character name before saving to your Character Vault.');
      return;
    }
    const promoted = promoteBookCharacterToVault(
      char,
      config.artStylePreset,
      config.artStylePrompt
    );
    onSaveVaultCharacter(promoted);
    handleUpdateCharacter(char.id, {
      vaultCharacterId: promoted.id,
      lockedArtStyle: promoted.lockedArtStyle,
      visualDNA: promoted.visualDNA,
      outfits: promoted.outfits,
      activeOutfitId: promoted.outfits[0]?.id,
      turnaroundSheetUrl: promoted.turnaroundSheetUrl,
    });
    setSavedToVaultNoticeId(char.id);
    setTimeout(() => {
      setSavedToVaultNoticeId((prev) => (prev === char.id ? null : prev));
    }, 3000);
  };

  const handleBookOutfitChange = (
    char: CharacterBibleEntry,
    nextOutfitId: string
  ) => {
    const chosenOutfit = (char.outfits || []).find((o) => o.id === nextOutfitId);
    const updates: Partial<CharacterBibleEntry> = {
      activeOutfitId: nextOutfitId,
    };
    if (hasStructuredDNA(char.visualDNA)) {
      updates.visualDescriptor = buildVisualDescriptorFromDNA(
        char.visualDNA,
        chosenOutfit
      );
    }
    handleUpdateCharacter(char.id, updates);
  };

  const handleAutoExtractCharacters = async () => {
    if (project.sources.length === 0) {
      onError('Add at least one story note, voice recording, or image first so AI can extract characters.');
      return;
    }
    setIsExtractingChars(true);
    onError(null);
    try {
      const extracted = await extractCharactersFromNotes(project.sources, config);
      if (extracted.length === 0) {
        onError('No clear characters were found in your notes. Try adding more detail or creating one manually.');
        return;
      }
      const existingNames = new Set(
        characterBibleRef.current
          .map((c) => c.name.trim().toLowerCase())
          .filter(Boolean)
      );
      const newEntries: CharacterBibleEntry[] = extracted
        .filter((c) => !existingNames.has(c.name.trim().toLowerCase()))
        .map((c) => ({
          id: generateId(),
          name: c.name,
          role: c.role || 'Character',
          visualDescriptor: c.visualDescriptor,
        }));
      commitCharacterBible([...characterBibleRef.current, ...newEntries]);
    } catch (e: any) {
      onError(e?.message || 'Failed to extract characters from notes.');
    } finally {
      setIsExtractingChars(false);
    }
  };

  const runPhotoToCartoonPipeline = async (
    charId: string,
    compressedPhoto: string
  ) => {
    setGeneratingSheetId(charId);
    setSheetStatusLabel('Analyzing photo...');
    onError(null);

    try {
      const currentChar = characterBibleRef.current.find((c) => c.id === charId);
      const photoAnalysis = await describeCharacterFromPhoto(
        toDataUri(compressedPhoto),
        {
          name: currentChar?.name?.trim() || undefined,
          role: currentChar?.role?.trim() || undefined,
          artStylePrompt: config.artStylePrompt,
        }
      );

      const latestChar =
        characterBibleRef.current.find((c) => c.id === charId) || currentChar;
      const mergedName =
        latestChar?.name?.trim() || photoAnalysis.suggestedName || 'Storybook Friend';
      const mergedRole =
        latestChar?.role?.trim() ||
        (photoAnalysis.subjectType === 'pet' ? 'Beloved Pet' : 'Main Character');
      const mergedDescriptor =
        photoAnalysis.visualDescriptor || latestChar?.visualDescriptor || '';

      handleUpdateCharacter(charId, {
        name: mergedName,
        role: mergedRole,
        visualDescriptor: mergedDescriptor,
        sourcePhotoBase64: compressedPhoto,
      });

      setSheetStatusLabel('Drawing cartoon...');
      const updatedChar: CharacterBibleEntry = {
        id: charId,
        name: mergedName,
        role: mergedRole,
        visualDescriptor: mergedDescriptor,
        sourcePhotoBase64: compressedPhoto,
      };
      const prompt = composeCharacterSheetPrompt(
        updatedChar,
        config.artStylePrompt,
        true
      );
      const result = await generateImageWithMeta(prompt, '1:1', {
        mode: 'character-sheet',
        referenceImages: [toDataUri(compressedPhoto)],
      });
      const compressedCartoon = await compressImageBase64(result.image, 1200, 0.92);
      handleUpdateCharacter(charId, {
        referenceImageBase64: compressedCartoon,
      });
    } catch (e: any) {
      onError(
        e?.message ||
          'Failed to create a cartoon character from the uploaded photo. Please try again.'
      );
    } finally {
      setGeneratingSheetId(null);
      setSheetStatusLabel('Drawing...');
    }
  };

  const handleCreateCartoonFromNewPhoto = (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (e) => {
      const dataUrl = e.target?.result as string;
      if (!dataUrl) return;
      const compressedPhoto = await compressImageBase64(dataUrl, 1024, 0.9);
      const newChar: CharacterBibleEntry = {
        id: generateId(),
        name: '',
        role: 'Main Character',
        visualDescriptor: '',
        sourcePhotoBase64: compressedPhoto,
      };
      commitCharacterBible([...characterBibleRef.current, newChar]);
      await runPhotoToCartoonPipeline(newChar.id, compressedPhoto);
    };
    reader.readAsDataURL(file);
    event.target.value = '';
  };

  const handleCharacterPhotoUpload = (
    charId: string,
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (e) => {
      const dataUrl = e.target?.result as string;
      if (!dataUrl) return;
      const compressedPhoto = await compressImageBase64(dataUrl, 1024, 0.9);
      handleUpdateCharacter(charId, { sourcePhotoBase64: compressedPhoto });
      await runPhotoToCartoonPipeline(charId, compressedPhoto);
    };
    reader.readAsDataURL(file);
    event.target.value = '';
  };

  const handleGenerateCharacterSheet = async (character: CharacterBibleEntry) => {
    const hasPhoto = Boolean(character.sourcePhotoBase64);
    if (!hasPhoto && (!character.name.trim() || !character.visualDescriptor.trim())) {
      onError('Please enter a Character Name & Visual Descriptor, or upload a photo of a dog/person first.');
      return;
    }
    setGeneratingSheetId(character.id);
    setSheetStatusLabel(hasPhoto ? 'Drawing cartoon...' : 'Drawing...');
    onError(null);
    try {
      const prompt = composeCharacterSheetPrompt(
        character,
        config.artStylePrompt,
        hasPhoto
      );
      const result = await generateImageWithMeta(prompt, '1:1', {
        mode: 'character-sheet',
        referenceImages: character.sourcePhotoBase64
          ? [toDataUri(character.sourcePhotoBase64)]
          : undefined,
      });
      const compressed = await compressImageBase64(result.image, 1200, 0.92);
      handleUpdateCharacter(character.id, { referenceImageBase64: compressed });
    } catch (e: any) {
      onError(e?.message || 'Failed to generate cartoon character sheet.');
    } finally {
      setGeneratingSheetId(null);
      setSheetStatusLabel('Drawing...');
    }
  };

  const handleArtPresetChange = (preset: ChildrensArtStylePreset) => {
    onUpdateConfig({
      artStylePreset: preset,
      artStylePrompt:
        preset === 'custom'
          ? config.artStylePrompt
          : getArtStyleDefaultPrompt(preset),
    });
  };

  const hasProcessingSources = project.sources.some((s) => s.isProcessing);

  return (
    <div className="animate-in fade-in slide-in-from-bottom-2 editor-kids-setup max-w-4xl mx-auto space-y-4 sm:space-y-5">
      <div className="editor-heading">
        <span className="editor-step-eyebrow">Step 1 of 3</span>
        <h1>Tell your story</h1>
        <p>Start with a note, recording, or image. Lore will turn it into a storyboard using the story plan below.</p>
      </div>

      <section aria-label="Story sources">
        <SourceInput
          sources={project.sources}
          onUpdate={(newSources) => onUpdateProject({ sources: newSources })}
        />
      </section>

      <section className="kids-story-plan" aria-labelledby="kids-story-plan-title">
        <div className="kids-story-plan-heading">
          <div>
            <span className="kids-story-plan-kicker">Your story plan</span>
            <h2 id="kids-story-plan-title">Ready-to-use creative defaults</h2>
          </div>
          <span className="kids-story-plan-badge"><Check size={13} /> Recommended</span>
        </div>
        <dl className="kids-story-plan-grid">
          <div><dt>Audience</dt><dd>{ageGroup?.label || `Ages ${config.ageGroup}`}</dd></div>
          <div><dt>Length</dt><dd>{config.targetPageCount} pages</dd></div>
          <div><dt>Story</dt><dd>{storyStyle?.label || config.storyStyle}</dd></div>
          <div><dt>Artwork</dt><dd>{artStyle?.label || config.artStylePreset}</dd></div>
        </dl>
        <div className="kids-story-plan-footer">
          <span>{trimSpec.shortLabel} · {preferredLayoutMode === 'facing' ? 'Facing spreads' : 'Every page illustrated'}{characterBible.length > 0 ? ` · ${characterBible.length} ${characterBible.length === 1 ? 'character' : 'characters'}` : ''}</span>
          <button
            type="button"
            className="kids-customize-button"
            aria-expanded={showCustomization}
            aria-controls="kids-book-customization"
            onClick={() => setShowCustomization((current) => !current)}
          >
            <Settings2 size={16} /> {showCustomization ? 'Hide customization' : 'Customize story & book settings'}
          </button>
        </div>
      </section>

      {showCustomization && (
        <div id="kids-book-customization" className="space-y-4 sm:space-y-5">
      <EditorOptions title="Book details, length & print" summary={trimSpec.label}>
        <div className="space-y-5">
        {/* Author Name */}
        <div>
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <label htmlFor="kids-author-name" className="flex items-center gap-1.5 text-xs font-bold text-slate-600 uppercase tracking-wider">
              <UserIcon size={13} className="text-blue-600" />
              Author / Creator Name
            </label>
            {accountAuthorName && (project.authorName || '').trim() !== accountAuthorName && (
              <button
                type="button"
                onClick={() => onAuthorNameChange(accountAuthorName)}
                className="text-xs font-semibold text-blue-600 hover:text-blue-800 transition-colors"
              >
                Use account name ({accountAuthorName})
              </button>
            )}
          </div>
          <input
            id="kids-author-name"
            type="text"
            value={project.authorName !== undefined ? project.authorName : accountAuthorName}
            onChange={(e) => onAuthorNameChange(e.target.value)}
            placeholder={accountAuthorName || 'e.g., Maya Lin'}
            className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-400 focus:border-blue-400 outline-none text-slate-800 text-sm font-medium"
          />
          {accountAuthorName && (
            <p className="text-[11px] text-slate-500 mt-1">
              Auto-filled from your account ({accountAuthorName}) — edit anytime for this book.
            </p>
          )}
        </div>

        {/* Age Group */}
        <div>
          <label className="block text-xs font-bold text-slate-600 uppercase tracking-wider mb-2">
            Age Band
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {CHILDRENS_AGE_GROUPS.map((age) => {
              const active = config.ageGroup === age.id;
              return (
                <button
                  key={age.id}
                  type="button"
                  onClick={() => onUpdateConfig({ ageGroup: age.id })}
                  className={`text-left p-3.5 rounded-xl border transition-all ${
                    active
                      ? 'bg-white border-blue-500 ring-1 ring-blue-500 shadow-sm'
                      : 'bg-white border-slate-200 hover:border-blue-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className={`font-bold text-sm ${active ? 'text-blue-700' : 'text-slate-800'}`}>
                      {age.label}
                    </span>
                    <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-100">
                      {age.formatLabel}
                    </span>
                  </div>
                  <div className="text-[11px] font-semibold text-blue-600 mb-1">
                    {age.wordsPerPage}
                  </div>
                  <p className="text-xs text-slate-500 leading-snug">
                    {age.description}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Trim Size */}
        <div>
          <label className="block text-xs font-bold text-slate-600 uppercase tracking-wider mb-2">
            KDP Trim Size
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {Object.values(CHILDRENS_TRIM_SIZES).map((trim) => {
              const active = config.trimSize === trim.id;
              return (
                <button
                  key={trim.id}
                  type="button"
                  onClick={() => onUpdateConfig({ trimSize: trim.id })}
                  className={`text-left p-3 rounded-xl border transition-all ${
                    active
                      ? 'bg-white border-blue-500 ring-1 ring-blue-500 shadow-sm'
                      : 'bg-white border-slate-200 hover:border-blue-300'
                  }`}
                >
                  <div className={`font-bold text-sm ${active ? 'text-blue-700' : 'text-slate-800'}`}>
                    {trim.label}
                  </div>
                  <div className="text-[11px] text-slate-400 font-medium mt-0.5">
                    Art ratio {trim.aspectRatio}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1 leading-snug">
                    {trim.description}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Target Page Count & Bleed */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="flex items-center justify-between gap-2 mb-2">
              <label className="block text-xs font-bold text-slate-600 uppercase tracking-wider">
                Target Book Length (Pages)
              </label>
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-slate-400 font-medium">Custom:</span>
                <input
                  type="number"
                  min={6}
                  max={48}
                  step={2}
                  value={config.targetPageCount}
                  onChange={(e) => {
                    const val = parseInt(e.target.value, 10);
                    if (Number.isFinite(val)) {
                      onUpdateConfig({
                        targetPageCount: Math.max(6, Math.min(48, val)),
                      });
                    }
                  }}
                  aria-label="Custom target page count"
                  className="w-16 px-2 py-1 text-xs font-bold text-center bg-slate-50 border border-slate-200 rounded-md text-slate-800 focus:ring-2 focus:ring-blue-400 outline-none"
                />
              </div>
            </div>
            <div className="grid grid-cols-4 gap-2">
              {CHILDRENS_PAGE_COUNTS.map((count) => {
                const active = config.targetPageCount === count;
                return (
                  <button
                    key={count}
                    type="button"
                    onClick={() => onUpdateConfig({ targetPageCount: count })}
                    className={`py-2 rounded-lg text-sm font-bold border transition-all ${
                      active
                        ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-blue-300'
                    }`}
                  >
                    {count}p
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-slate-500 mt-2">
              Includes 4 front/back pages (Title, Copyright/Dedication, End) +{' '}
              <strong>{storySlots}</strong> story pages. Shorter books (&lt;24p) are fully supported.
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-bold text-slate-600 uppercase tracking-wider">
                  KDP Full Bleed
                </div>
                <p className="text-xs text-slate-500 mt-1 leading-snug">
                  Adds <span className="font-semibold">0.125&quot;</span> width and{' '}
                  <span className="font-semibold">0.25&quot;</span> height so full-page
                  art prints cleanly edge-to-edge.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={config.includeBleed}
                onClick={() =>
                  onUpdateConfig({ includeBleed: !config.includeBleed })
                }
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                  config.includeBleed ? 'bg-blue-600' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                    config.includeBleed ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
            <div className="mt-3 pt-2 border-t border-slate-100 text-[11px] font-mono text-slate-500">
              PDF page size:{' '}
              <span className="font-bold text-slate-700">
                {config.includeBleed
                  ? `${trimSpec.bleedWidthIn}" × ${trimSpec.bleedHeightIn}" (with bleed)`
                  : `${trimSpec.widthIn}" × ${trimSpec.heightIn}" (no bleed)`}
              </span>
            </div>
          </div>
        </div>
        </div>
      </EditorOptions>

      <EditorOptions title="Storytelling & art direction" summary={artStyle?.label}>
        <div className="space-y-5">
        {/* Storytelling Style */}
        <div>
          <label className="block text-xs font-bold text-slate-600 uppercase tracking-wider mb-2">
            Storytelling Style
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
            {CHILDRENS_STORY_STYLES.map((style) => {
              const active = config.storyStyle === style.id;
              return (
                <button
                  key={style.id}
                  type="button"
                  onClick={() => onUpdateConfig({ storyStyle: style.id })}
                  className={`text-left p-3 rounded-xl border transition-all ${
                    active
                      ? 'bg-white border-blue-500 ring-1 ring-blue-500 shadow-sm'
                      : 'bg-white border-slate-200 hover:border-blue-300'
                  }`}
                >
                  <div className={`font-bold text-sm ${active ? 'text-blue-700' : 'text-slate-800'}`}>
                    {style.label}
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5 leading-snug">
                    {style.description}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Art Style Preset + Locked Prompt */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <label htmlFor="kids-art-preset" className="flex items-center gap-1.5 text-xs font-bold text-slate-600 uppercase tracking-wider">
              <Palette size={13} className="text-blue-600" />
              Art Style Preset
            </label>
            <select
              id="kids-art-preset"
              value={config.artStylePreset}
              onChange={(e) =>
                handleArtPresetChange(e.target.value as ChildrensArtStylePreset)
              }
              className="px-3 py-1.5 text-xs font-semibold bg-white border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-400 outline-none text-slate-700"
            >
              {CHILDRENS_ART_STYLE_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="kids-art-prompt" className="block text-[11px] font-semibold text-slate-500 mb-1">
              Locked Global Art Style Prompt (applied to every character sheet, page &amp; cover)
            </label>
            <textarea
              id="kids-art-prompt"
              value={config.artStylePrompt}
              onChange={(e) =>
                onUpdateConfig({
                  artStylePrompt: e.target.value,
                  artStylePreset:
                    CHILDRENS_ART_STYLE_PRESETS.find(
                      (p) => p.defaultPrompt === e.target.value
                    )?.id || 'custom',
                })
              }
              rows={3}
              className="w-full p-3.5 bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-400 outline-none text-slate-800 text-sm leading-relaxed"
              placeholder="Describe the exact medium, palette, brushwork, and lighting..."
            />
          </div>
        </div>
        </div>
      </EditorOptions>

      <EditorOptions title="Characters (optional)" summary={characterBible.length === 1 ? '1 character' : `${characterBible.length} characters`}>
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
            <p className="text-xs text-slate-500 mt-0.5">
              Lock character descriptions and attach reference sheets so every
              page keeps identical faces, outfits, and colors.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowVaultPicker(true)}
              className="flex items-center gap-1.5 text-xs font-bold px-3.5 py-2 rounded-lg bg-blue-950 hover:bg-blue-900 text-white shadow-xs transition-colors whitespace-nowrap"
              title="Import a saved character from your Character Vault"
            >
              <Users size={14} />
              Add from Character Vault
              {vaultCharacters.length > 0 ? ` (${vaultCharacters.length})` : ''}
            </button>
            <button
              type="button"
              onClick={() => newPhotoInputRef.current?.click()}
              disabled={generatingSheetId !== null}
              className="flex items-center gap-1.5 text-xs font-bold px-3.5 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white shadow-xs transition-colors disabled:opacity-50 whitespace-nowrap"
              title="Upload a photo of a dog, pet, or person to turn them into a cartoon character"
            >
              <Camera size={14} />
              Photo → Cartoon Character
            </button>
            <input
              ref={newPhotoInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handleCreateCartoonFromNewPhoto}
            />
            <button
              type="button"
              onClick={handleAutoExtractCharacters}
              disabled={isExtractingChars || project.sources.length === 0}
              className="flex items-center gap-1.5 text-xs font-bold px-3.5 py-2 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              {isExtractingChars ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Sparkles size={14} />
              )}
              {isExtractingChars
                ? 'Extracting...'
                : 'Auto-Extract from Notes'}
            </button>
            <button
              type="button"
              onClick={handleAddCharacter}
              className="flex items-center gap-1.5 text-xs font-bold px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap"
            >
              <Plus size={14} />
              Add Character
            </button>
          </div>
        </div>

        {characterBible.length === 0 ? (
          <div className="text-center py-10 px-4 border-2 border-dashed border-slate-200 rounded-xl bg-slate-50/50 space-y-3">
            <Users size={28} className="mx-auto text-slate-300" />
            <div>
              <p className="text-sm font-semibold text-slate-700">
                Pull locked characters from your Vault, turn a real photo into a cartoon, or add below
              </p>
              <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                Characters added from your Character Vault carry their 3-view turnaround sheet, Visual DNA, and outfits as an independent snapshot for this book.
              </p>
            </div>
            <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
              {vaultCharacters.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowVaultPicker(true)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-950 hover:bg-blue-900 text-white text-xs font-bold shadow-sm transition-colors"
                >
                  <Users size={15} />
                  Add from Character Vault ({vaultCharacters.length})
                </button>
              )}
              <button
                type="button"
                onClick={() => newPhotoInputRef.current?.click()}
                disabled={generatingSheetId !== null}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold shadow-sm transition-colors disabled:opacity-50"
              >
                <Camera size={15} />
                Upload Photo of Dog or Person → Cartoon
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {characterBible.map((char) => {
              const isGenSheet = generatingSheetId === char.id;
              const sheetImg = getCharacterSheetImage(char);
              const isTurnaroundSheet = Boolean(char.turnaroundSheetUrl);
              const isLinkedToVault = Boolean(char.vaultCharacterId);
              const outfits = Array.isArray(char.outfits) ? char.outfits : [];
              const activeOutfitId = char.activeOutfitId || outfits[0]?.id || '';

              return (
                <div
                  key={char.id}
                  className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row gap-4"
                >
                  {/* Reference Sheet Preview / Photo-to-Cartoon Actions */}
                  <div className="w-full md:w-48 shrink-0 flex flex-col items-center gap-2">
                    <div className="w-40 h-40 md:w-48 md:h-48 rounded-xl bg-white border border-slate-200 overflow-hidden flex items-center justify-center relative shadow-xs">
                      {sheetImg ? (
                        <>
                          <img
                            src={toDataUri(sheetImg)}
                            alt={char.name || 'Cartoon character'}
                            referrerPolicy="no-referrer"
                            className={`w-full h-full ${
                              isTurnaroundSheet ? 'object-contain bg-white' : 'object-cover'
                            }`}
                          />
                          <button
                            type="button"
                            onClick={() =>
                              handleUpdateCharacter(char.id, {
                                referenceImageBase64: undefined,
                                turnaroundSheetUrl: undefined,
                              })
                            }
                            className="absolute top-1.5 right-1.5 p-1 bg-white/90 hover:bg-red-50 text-slate-500 hover:text-red-600 rounded-md shadow-xs"
                            title="Remove character sheet"
                          >
                            <Trash2 size={12} />
                          </button>
                        </>
                      ) : (
                        <div className="text-center p-3 text-slate-400">
                          <ImageIcon size={24} className="mx-auto mb-1 opacity-60" />
                          <span className="text-[11px] font-medium block">
                            No Cartoon Sheet Yet
                          </span>
                        </div>
                      )}

                      {/* Mini Original Photo Preview Badge when created from a real photo */}
                      {char.sourcePhotoBase64 && (
                        <div
                          className="absolute bottom-1.5 left-1.5 flex items-center gap-1 bg-white/95 backdrop-blur-xs border border-slate-200 rounded-lg p-1 pr-1.5 shadow-sm"
                          title="Original uploaded photo used for cartoon likeness"
                        >
                          <img
                            src={toDataUri(char.sourcePhotoBase64)}
                            alt="Uploaded photo"
                            className="w-8 h-8 rounded-md object-cover border border-slate-200"
                          />
                          <div className="leading-tight">
                            <span className="text-[9px] font-bold uppercase tracking-wider text-purple-700 block">
                              Photo
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                handleUpdateCharacter(char.id, {
                                  sourcePhotoBase64: undefined,
                                })
                              }
                              className="text-[9px] text-slate-400 hover:text-red-600 flex items-center gap-0.5"
                              title="Detach uploaded photo"
                            >
                              <X size={9} /> Clear
                            </button>
                          </div>
                        </div>
                      )}

                      {isGenSheet && (
                        <div className="absolute inset-0 bg-white/85 backdrop-blur-xs flex flex-col items-center justify-center text-blue-600 p-2 text-center">
                          <Loader2 size={24} className="animate-spin mb-1" />
                          <span className="text-[11px] font-bold">
                            {sheetStatusLabel}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="flex gap-1.5 w-full">
                      <button
                        type="button"
                        onClick={() => handleGenerateCharacterSheet(char)}
                        disabled={isGenSheet || generatingSheetId !== null}
                        className="flex-1 flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-bold transition-colors disabled:opacity-50"
                        title={
                          char.sourcePhotoBase64
                            ? 'Regenerate cartoon character matching your uploaded photo & art style'
                            : 'Generate 1:1 full-body cartoon character sheet'
                        }
                      >
                        <Wand2 size={12} />
                        {sheetImg ? 'Regen Sheet' : 'Draw Cartoon'}
                      </button>
                      <button
                        type="button"
                        onClick={() => uploadInputRefs.current[char.id]?.click()}
                        disabled={isGenSheet || generatingSheetId !== null}
                        className="px-2.5 py-1.5 rounded-lg bg-purple-50 hover:bg-purple-100 text-purple-700 border border-purple-200 text-[11px] font-bold flex items-center gap-1 transition-colors disabled:opacity-50"
                        title="Upload a photo of a dog, pet, or person to cartoonize"
                      >
                        <Camera size={12} />
                        <span>Photo</span>
                      </button>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        ref={(el) => {
                          uploadInputRefs.current[char.id] = el;
                        }}
                        onChange={(e) => handleCharacterPhotoUpload(char.id, e)}
                      />
                    </div>
                  </div>

                  {/* Character Fields */}
                  <div className="flex-1 space-y-3">
                    <div className="flex items-start gap-2">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 flex-1">
                        <div>
                          <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                            Name
                          </label>
                          <input
                            type="text"
                            value={char.name}
                            onChange={(e) =>
                              handleUpdateCharacter(char.id, {
                                name: e.target.value,
                              })
                            }
                            placeholder="e.g., Barnaby Bear"
                            className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm font-bold text-slate-800 focus:ring-2 focus:ring-blue-400 outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                            Role
                          </label>
                          <input
                            type="text"
                            value={char.role}
                            onChange={(e) =>
                              handleUpdateCharacter(char.id, {
                                role: e.target.value,
                              })
                            }
                            placeholder="Main Character, Sidekick, Parent..."
                            className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm text-slate-700 focus:ring-2 focus:ring-blue-400 outline-none"
                          />
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteCharacter(char.id)}
                        className="mt-5 p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                        title="Delete character"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>

                    {/* Vault Status / 1-Click Save to Vault & Book Outfit Selector */}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-500">
                        {isLinkedToVault ? (
                          <>
                            <span className="font-semibold text-emerald-700 flex items-center gap-1">
                              <Lock size={11} />
                              Vault Snapshot
                            </span>
                            {char.seriesTag && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-slate-700 font-medium">
                                  {char.seriesTag}
                                </span>
                              </>
                            )}
                            {savedToVaultNoticeId === char.id && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-emerald-700 font-semibold flex items-center gap-1">
                                  <Check size={12} /> Saved to Character Vault
                                </span>
                              </>
                            )}
                          </>
                        ) : (
                          onSaveVaultCharacter && (
                            <button
                              type="button"
                              onClick={() => handleSaveBookCharacterToVault(char)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:border-blue-300 hover:text-blue-700 text-slate-700 text-[11px] font-semibold transition-colors whitespace-nowrap"
                              title="Save this book-only character to your account-wide Character Vault for reuse in future books"
                            >
                              <BookmarkPlus size={12} />
                              Save to Vault
                            </button>
                          )
                        )}
                      </div>

                      {outfits.length > 0 && (
                        <div className="flex items-center gap-1.5">
                          <Shirt size={13} className="text-blue-600 shrink-0" />
                          <span className="text-[11px] font-semibold text-slate-500">
                            Book Outfit:
                          </span>
                          <select
                            value={activeOutfitId}
                            onChange={(e) =>
                              handleBookOutfitChange(char, e.target.value)
                            }
                            className="px-2.5 py-1 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-blue-400 outline-none"
                          >
                            {outfits.map((outfit) => (
                              <option key={outfit.id} value={outfit.id}>
                                {outfit.name || 'Outfit'}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                        Locked Visual Descriptor (Species/Age, Hair/Fur, Exact Clothing, Colors, Accessories)
                      </label>
                      <textarea
                        value={char.visualDescriptor}
                        onChange={(e) =>
                          handleUpdateCharacter(char.id, {
                            visualDescriptor: e.target.value,
                          })
                        }
                        rows={3}
                        placeholder="e.g., Small round cinnamon-brown bear cub with cream muzzle, bright curious eyes, wearing a knitted mustard-yellow scarf and tiny blue rain boots..."
                        className="w-full p-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-700 leading-relaxed focus:ring-2 focus:ring-blue-400 outline-none"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        </div>
      </EditorOptions>

      {/* Character Vault Picker Modal */}
      {showVaultPicker && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 sm:backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in">
          <div className="bg-white w-full max-w-4xl max-h-[90dvh] rounded-t-2xl sm:rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
            <div className="bg-blue-950 text-white px-5 py-4 flex items-center justify-between gap-3 shrink-0">
              <div>
                <h3 className="font-serif font-bold text-lg">
                  Add from Character Vault
                </h3>
                <p className="text-xs text-blue-200 mt-0.5">
                  Choose an outfit for this book. Lore saves an independent snapshot inside this book so future Vault edits never break older stories.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowVaultPicker(false)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center p-2 text-blue-200 hover:text-white hover:bg-white/10 rounded-lg shrink-0"
                aria-label="Close character vault picker"
              >
                <X size={20} />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto scroll-touch p-5 bg-slate-50 pb-safe">
              {sortedVaultCharacters.length === 0 ? (
                <div className="text-center py-12 px-4 bg-white rounded-xl border border-dashed border-slate-300">
                  <Users size={28} className="mx-auto text-slate-300 mb-3" />
                  <p className="text-sm font-semibold text-slate-800">
                    No saved characters in your Vault yet
                  </p>
                  <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                    Open the &ldquo;Characters&rdquo; tab in your Library Dashboard to build and lock reusable characters with 3-view turnaround sheets, or click &ldquo;Save to Vault&rdquo; on any character in this book.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {sortedVaultCharacters.map((vChar) => {
                    const alreadyInBook = characterBible.some(
                      (c) => c.vaultCharacterId === vChar.id
                    );
                    const outfits = vChar.outfits || [];
                    const selectedOutfitId =
                      pickerOutfitMap[vChar.id] || outfits[0]?.id || '';
                    const isLocked = vChar.status === 'locked';
                    const styleMismatch =
                      vChar.lockedArtStyle &&
                      vChar.lockedArtStyle !== config.artStylePreset;
                    const styleLabel =
                      CHILDRENS_ART_STYLE_PRESETS.find(
                        (p) => p.id === vChar.lockedArtStyle
                      )?.label || vChar.lockedArtStyle;

                    return (
                      <div
                        key={vChar.id}
                        className="bg-white rounded-xl border border-slate-200 overflow-hidden flex flex-col"
                      >
                        <div className="aspect-[16/9] bg-white border-b border-slate-100 flex items-center justify-center overflow-hidden">
                          {vChar.turnaroundSheetUrl ? (
                            <img
                              src={toDataUri(vChar.turnaroundSheetUrl)}
                              alt={`${vChar.name} turnaround sheet`}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-contain bg-white"
                            />
                          ) : (
                            <div className="text-center text-slate-400 p-4">
                              <ImageIcon size={24} className="mx-auto mb-1 opacity-50" />
                              <span className="text-xs">No turnaround sheet</span>
                            </div>
                          )}
                        </div>

                        <div className="p-4 flex-1 flex flex-col space-y-3">
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <h4 className="font-serif font-bold text-base text-slate-900">
                                {vChar.name || 'Untitled Character'}
                              </h4>
                              <span
                                className={`text-xs font-semibold flex items-center gap-1 whitespace-nowrap ${
                                  isLocked ? 'text-emerald-700' : 'text-slate-500'
                                }`}
                              >
                                {isLocked ? <Lock size={11} /> : <Unlock size={11} />}
                                {isLocked ? 'Locked' : 'Draft'}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500 mt-0.5">
                              <span>{vChar.role || 'Character'}</span>
                              {vChar.seriesTag && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-slate-700 font-medium">
                                    {vChar.seriesTag}
                                  </span>
                                </>
                              )}
                              <span aria-hidden="true">·</span>
                              <span>{styleLabel}</span>
                            </div>
                          </div>

                          {styleMismatch && (
                            <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2">
                              <span>
                                Sheet style is {styleLabel}.
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateConfig({
                                    artStylePreset: vChar.lockedArtStyle,
                                    artStylePrompt:
                                      vChar.lockedArtStylePrompt ||
                                      getArtStyleDefaultPrompt(vChar.lockedArtStyle),
                                  })
                                }
                                className="font-bold text-amber-900 underline hover:text-amber-700 whitespace-nowrap"
                              >
                                Match Book Style
                              </button>
                            </div>
                          )}

                          {outfits.length > 0 && (
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                Outfit for this book
                              </label>
                              <select
                                value={selectedOutfitId}
                                onChange={(e) =>
                                  setPickerOutfitMap((prev) => ({
                                    ...prev,
                                    [vChar.id]: e.target.value,
                                  }))
                                }
                                className="w-full h-9 px-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-800 focus:bg-white focus:ring-2 focus:ring-blue-400 outline-none"
                              >
                                {outfits.map((outfit) => (
                                  <option key={outfit.id} value={outfit.id}>
                                    {outfit.name}
                                    {outfit.description
                                      ? ` — ${outfit.description.slice(0, 48)}`
                                      : ''}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                          <div className="pt-1 mt-auto flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => handleAddFromVault(vChar)}
                              className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors whitespace-nowrap flex items-center gap-1.5 ${
                                alreadyInBook
                                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100'
                                  : 'bg-blue-600 hover:bg-blue-500 text-white'
                              }`}
                            >
                              {alreadyInBook ? (
                                <>
                                  <Check size={13} />
                                  Added (Add Again)
                                </>
                              ) : (
                                <>
                                  <Plus size={13} />
                                  Add to Book
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="px-5 py-3 bg-white border-t border-slate-200 flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setShowVaultPicker(false)}
                className="px-4 py-2 rounded-lg bg-blue-950 hover:bg-blue-900 text-white text-xs font-bold"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      <EditorOptions title="Page layout & special instructions" summary={preferredLayoutMode === 'facing' ? 'Facing spreads' : 'Every page illustrated'}>
        <div className="space-y-4">
        <label htmlFor="kids-special-instructions" className="block text-sm font-semibold">Special instructions</label>
        <textarea
          id="kids-special-instructions"
          value={project.customInstruction || ''}
          onChange={(e) => onUpdateProject({ customInstruction: e.target.value })}
          placeholder="e.g., 'Include a hidden ladybug on every page', 'Use gentle AABB rhymes about overcoming bedtime fears', 'Set in an autumn maple forest'..."
          className="w-full p-3.5 bg-white border border-amber-200 rounded-xl focus:ring-2 focus:ring-amber-400 outline-none text-slate-800 placeholder:text-slate-400 text-sm"
          rows={3}
        />

        <div className="pt-2 border-t border-amber-200/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="text-xs font-bold text-amber-900 uppercase tracking-wider">
              Illustration Layout Mode
            </div>
            <p className="text-xs text-amber-800/80 mt-0.5">
              Generates <strong>{expectedEntries}</strong>{' '}
              {preferredLayoutMode === 'facing'
                ? `facing spreads (${expectedEntries * 2} story pages + 4 front/back = ${expectedEntries * 2 + 4}p)`
                : `fully illustrated story pages (every page has art + 4 front/back = ${expectedEntries + 4}p)`}
            </p>
          </div>
          <div className="inline-flex rounded-lg border border-amber-200 bg-white p-1 shrink-0">
            <button
              type="button"
              onClick={() => onPreferredLayoutModeChange('full-bleed')}
              className={`px-3 py-1.5 rounded-md text-xs font-bold transition-colors ${
                preferredLayoutMode === 'full-bleed'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Every Page Illustrated
            </button>
            <button
              type="button"
              onClick={() => onPreferredLayoutModeChange('facing')}
              className={`px-3 py-1.5 rounded-md text-xs font-bold transition-colors ${
                preferredLayoutMode === 'facing'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Facing Spreads
            </button>
          </div>
        </div>
        </div>
      </EditorOptions>
        </div>
      )}

      <div className="editor-stage-action">
        <button
          type="button"
          onClick={onGenerateStoryboard}
          disabled={project.sources.length === 0 || isGeneratingStoryboard || hasProcessingSources}
          className="editor-primary"
        >
          {isGeneratingStoryboard ? <Loader2 size={17} className="animate-spin" /> : null}
          {isGeneratingStoryboard ? 'Creating your storyboard…' : 'Create my storyboard'}
          {!isGeneratingStoryboard && <ArrowRight size={17} aria-hidden="true" />}
        </button>
        {project.sources.length === 0
          ? <p>Add a story source to continue.</p>
          : hasProcessingSources
            ? <p>Waiting for your sources to finish processing.</p>
            : <p>You’ll review the story and artwork plan before illustrating.</p>}
      </div>
    </div>
  );
};
