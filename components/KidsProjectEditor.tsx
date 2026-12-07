import { getPicturePageLayout } from '../services/pictureBookTypography';
import React, { useEffect, useRef, useState } from 'react';
import {
  BookOutline,
  BookProject,
  CharacterBibleEntry,
  ChildrensConfig,
  CloudExportRecord,
  PicturePage,
  Source,
  SourceType,
  User,
  VaultCharacter,
} from '../types';
import {
  generateChildrensStoryboard,
  generateImageWithMeta,
} from '../services/ai';
import { getUserDefaultAuthorName } from '../services/cloud';
import {
  ModelPreferences,
  ModelPreferencesService,
  findPreset,
} from '../services/models';
import {
  composeChildrensCoverPrompt,
  compressImageBase64,
  createDefaultChildrensConfig,
  getTrimSpec,
} from '../services/kidsPresets';
import { collectOrderedReferencesForCover } from '../services/characterVault';
import { KidsProjectSetup } from './KidsProjectSetup';
import { KidsStoryboardBuilder } from './KidsStoryboardBuilder';
import { KidsBookStudio } from './KidsBookStudio';
import { usePhoneLayout } from '../hooks/usePhoneLayout';
import { EditorChrome } from './EditorChrome';
import { useConfirmation } from './ActionConfirmation';
import {
  AlertTriangle,
  BookOpen,
  Palette,
  Sparkles,
} from 'lucide-react';

interface KidsProjectEditorProps {
  project: BookProject;
  onPatchProject: (projectId: string, updater: (project: BookProject) => BookProject) => void;
  onBack: () => void;
  user?: User;
  onOpenModels?: () => void;
  vaultCharacters?: VaultCharacter[];
  onSaveVaultCharacter?: (character: VaultCharacter) => void;
  onExportSaved?: (record: CloudExportRecord) => void;
  onPreviewBook?: () => void;
  editPageRequest?: { pageId: string };
  onEditRequestHandled: () => void;
  phonePagePositions?: Map<string, string>;
  onPhoneExport?: () => void;
}

const KIDS_STEPS = [
  { id: 0, title: 'Story', icon: Sparkles },
  { id: 1, title: 'Review', icon: BookOpen },
  { id: 2, title: 'Studio', icon: Palette },
];

const generateId = () => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
};

export const KidsProjectEditor: React.FC<KidsProjectEditorProps> = ({
  project,
  onPatchProject,
  onBack,
  user,
  onOpenModels,
  vaultCharacters = [],
  onSaveVaultCharacter,
  onExportSaved,
  onPreviewBook,
  editPageRequest,
  onEditRequestHandled,
  phonePagePositions,
  onPhoneExport,
}) => {
  const [localTitle, setLocalTitle] = useState(project.title);
  const [showBookSettings, setShowBookSettings] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const phone = usePhoneLayout();
  const confirm = useConfirmation();
  const [selectedPageId, setSelectedPageId] = useState(() => editPageRequest?.pageId ?? (phone ? phonePagePositions?.get(project.id) : '') ?? '');
  const selectPage = (id: string) => {
    setSelectedPageId(id);
    if (phone) phonePagePositions?.set(project.id, id);
  };
  const workspaceRef = useRef<HTMLElement>(null);
  const previousStep = useRef(project.currentStep);
  const latestTitle = useRef(localTitle);
  latestTitle.current = localTitle;
  const latestProject = useRef(project);
  latestProject.current = project;
  const [isGeneratingStoryboard, setIsGeneratingStoryboard] = useState(false);
  const [isGeneratingCover, setIsGeneratingCover] = useState(false);
  const storyboardPending = useRef(false);
  const coverPending = useRef(false);
  const [preferredLayoutMode, setPreferredLayoutMode] = useState<
    'facing' | 'full-bleed'
  >(() => project.pictureBookLayoutMode ?? (project.picturePages?.some((page) => getPicturePageLayout(page) === 'facing-text-left-art-right') ? 'facing' : 'full-bleed'));
  const [error, setError] = useState<string | null>(null);
  const [modelPrefs, setModelPrefs] = useState<ModelPreferences>(() =>
    ModelPreferencesService.getPreferences()
  );

  useEffect(() => {
    return ModelPreferencesService.subscribe(setModelPrefs);
  }, []);

  useEffect(() => {
    setLocalTitle(project.title);
  }, [project.id, project.title]);

  const activeWritingPreset = findPreset('writing', modelPrefs.writing);
  const activeImagePreset = findPreset('image', modelPrefs.image);
  const config = createDefaultChildrensConfig(project.childrensConfig);
  const characterBible = project.characterBible || [];
  const picturePages = project.picturePages || [];

  const patchProject = (getUpdates: (latest: BookProject) => Partial<BookProject>) =>
    onPatchProject(project.id, (latest) => ({ ...latest, ...getUpdates(latest) }));

  const updateProject = (updates: Partial<BookProject>) => patchProject(() => updates);

  const storySourceId = `story-note:${project.id}`;
  const storyNote = project.sources.find((source) => source.id === storySourceId)?.content ?? '';
  const updateSources = (update: (sources: Source[]) => Source[]) =>
    patchProject((latest) => ({ sources: update(latest.sources) }));

  const updateStoryNote = (content: string) => updateSources((sources) => {
    const remaining = sources.filter((source) => source.id !== storySourceId);
    if (!content) return remaining;
    return [...remaining, { id: storySourceId, type: SourceType.TEXT, name: 'Story note', content, isProcessing: false }];
  });

  const addStoryNote = () => {
    const id = generateId();
    updateSources((sources) => sources.map((source) =>
      source.id === storySourceId ? { ...source, id, content: source.content.trim() } : source
    ));
  };

  const handleUpdateConfig = (updates: Partial<ChildrensConfig>) => {
    patchProject((latest) => ({
      childrensConfig: createDefaultChildrensConfig({
        ...latest.childrensConfig,
        ...updates,
      }),
    }));
  };

  const handlePreferredLayoutModeChange = (mode: 'facing' | 'full-bleed') => {
    setPreferredLayoutMode(mode);
    updateProject({ pictureBookLayoutMode: mode });
  };

  const accountAuthorName = getUserDefaultAuthorName(user);
  const effectiveAuthorName =
    project.authorName !== undefined ? project.authorName : accountAuthorName;

  const handleAuthorNameChange = (name: string) => {
    localStorage.setItem('lore_author_name', name);
    updateProject({ authorName: name });
  };

  const handleTitleBlur = () => {
    if (localTitle !== project.title) {
      patchProject((latest) => ({
        title: localTitle,
        outline: latest.outline ? { ...latest.outline, title: localTitle } : null,
      }));
    }
  };

  const handleGenerateStoryboard = async (event?: React.MouseEvent<HTMLButtonElement>) => {
    const sources = project.sources.filter((source) => source.id !== storySourceId || source.content.trim());
    if (storyboardPending.current || !sources.length || sources.some((source) => source.isProcessing)) return;
    if (picturePages.length > 0) {
      event?.currentTarget.focus({ preventScroll: true });
      const approved = await confirm({
        title: 'Regenerate storyboard?',
        description: `Lore will replace page text, illustration prompts, character assignments, layouts, and page artwork for “${localTitle.trim() || project.title}” when generation succeeds. Your cover stays in place.`,
        action: 'Regenerate storyboard',
        swipe: 'Swipe to regenerate storyboard',
      });
      if (!approved || storyboardPending.current) return;
      if (latestProject.current.picturePages !== project.picturePages) {
        setError('The storyboard changed while confirmation was open. Review the current pages before regenerating.');
        return;
      }
    }
    storyboardPending.current = true;
    setIsGeneratingStoryboard(true);
    setError(null);
    try {
      const result = await generateChildrensStoryboard(
        sources,
        config,
        characterBible,
        project.customInstruction,
        preferredLayoutMode
      );

      const newPages: PicturePage[] = result.pages.map((p, idx) => ({
        id: generateId(),
        pageNumber: idx + 1,
        storyText: p.storyText,
        illustrationPrompt: p.illustrationPrompt,
        characterIds: p.characterIds,
        layout: p.layout,
        layoutOverride: preferredLayoutMode === 'facing' ? true : undefined,
        imageStatus: 'idle',
      }));

      if (latestProject.current.picturePages !== project.picturePages) {
        setError('The storyboard changed during generation. Your page edits were kept.');
        return;
      }
      const titleEdited = latestTitle.current !== localTitle;
      patchProject((latest) => {
        if (latest.picturePages !== project.picturePages) return {};
        const latestConfig = createDefaultChildrensConfig(latest.childrensConfig);
        const title = !titleEdited && latest.title === project.title
          ? result.title || latest.title
          : latest.title;
        const description = latest.outline?.description !== project.outline?.description
          ? latest.outline?.description || ''
          : result.description || '';
        return {
          title,
          outline: {
            ...latest.outline,
            title,
            description,
            chapters: newPages.map((page) => ({
              chapterNumber: page.pageNumber,
              title: `Page ${page.pageNumber}`,
              summary: page.storyText,
            })),
          },
          picturePages: newPages,
          childrensConfig: {
            ...latestConfig,
            dedication: latestConfig.dedication === config.dedication
              ? result.dedication || latestConfig.dedication || ''
              : latestConfig.dedication,
          },
          currentStep: latest.currentStep === project.currentStep ? 1 : latest.currentStep,
        };
      });
    } catch (e: any) {
      setError(e?.message || 'Failed to generate storyboard.');
    } finally {
      storyboardPending.current = false;
      setIsGeneratingStoryboard(false);
    }
  };

  const handleGenerateCover = async () => {
    if (!project.outline || coverPending.current) return;
    coverPending.current = true;
    setIsGeneratingCover(true);
    setError(null);
    try {
      const trim = getTrimSpec(config.trimSize);
      const { referenceImages, referenceLabels, charRefIndexMap } =
        collectOrderedReferencesForCover(characterBible);
      const prompt = composeChildrensCoverPrompt(
        project.outline.title,
        project.outline.description,
        effectiveAuthorName,
        config,
        characterBible,
        referenceLabels,
        charRefIndexMap
      );

      const res = await generateImageWithMeta(prompt, trim.aspectRatio, {
        mode: 'cover',
        referenceImages,
        referenceLabels,
      });
      const compressed = await compressImageBase64(res.image, 1800, 0.92);

      patchProject((latest) => ({
        outline: latest.outline ? { ...latest.outline, coverImage: compressed } : null,
      }));
    } catch (e: any) {
      setError(e?.message || 'Failed to generate cover art.');
    } finally {
      coverPending.current = false;
      setIsGeneratingCover(false);
    }
  };

  const navigateStep = (step: number) => {
    if (step <= project.currentStep) {
      updateProject({ currentStep: step });
    } else {
      if (step === 1 && picturePages.length > 0) {
        updateProject({ currentStep: 1 });
      }
      if (step === 2 && picturePages.length > 0) {
        updateProject({ currentStep: 2 });
      }
    }
  };

  const handleUpdateOutline = (updatedOutline: BookOutline) => {
    const titleChanged = updatedOutline.title !== (project.outline?.title ?? project.title);
    if (titleChanged) setLocalTitle(updatedOutline.title);
    patchProject((latest) => {
      const title = titleChanged ? updatedOutline.title : latest.title;
      return {
        title,
        outline: {
          ...(latest.outline ?? updatedOutline),
          title,
          description: updatedOutline.description !== project.outline?.description
            ? updatedOutline.description
            : latest.outline?.description ?? updatedOutline.description,
        },
      };
    });
  };

  const patchPage = (
    pageId: string,
    getUpdates: (page: PicturePage) => Partial<PicturePage>
  ) => patchProject((latest) => ({
    picturePages: latest.picturePages?.map((page) =>
      page.id === pageId ? { ...page, ...getUpdates(page) } : page
    ),
  }));

  const updateStoryboardPages = (nextPages: PicturePage[]) => {
    const originalPages = new Map(picturePages.map((page) => [page.id, page]));
    patchProject((latest) => {
      const latestPages = new Map((latest.picturePages ?? []).map((page) => [page.id, page]));
      return {
        picturePages: nextPages.map((next) => {
          const original = originalPages.get(next.id);
          const current = latestPages.get(next.id);
          if (!original || !current) return next;

          const changedFields = Object.entries(next).filter(
            ([field, value]) => original[field as keyof PicturePage] !== value
          );
          return { ...current, ...Object.fromEntries(changedFields) };
        }),
      };
    });
  };

  useEffect(() => {
    window.scrollTo(0, 0);
    if (previousStep.current !== project.currentStep) {
      previousStep.current = project.currentStep;
      workspaceRef.current?.focus({ preventScroll: true });
    }
  }, [project.id, project.currentStep]);

  return (
    <div className="lore-editor" data-kind="picture">
      <EditorChrome
        title={localTitle}
        kind="picture"
        onBack={onBack}
        onOpenModels={onOpenModels}
        onOpenBookSettings={() => setShowBookSettings(true)}
        onOpenExport={project.currentStep === 2 ? onPhoneExport ?? (() => setShowExport(true)) : undefined}
        modelName={project.currentStep === 2 ? activeImagePreset.name : activeWritingPreset.name}
        stages={KIDS_STEPS}
        currentStage={project.currentStep}
        isStageReady={(stage) => stage > 0 && picturePages.length > 0}
        isStageComplete={(stage) => {
          if (!picturePages.length) return false;
          if (stage === 0) return true;
          if (stage === 1) return picturePages.every((page) => page.storyText?.trim());
          return picturePages.every((page) => page.imageBase64 && page.storyText?.trim());
        }}
        onStageChange={navigateStep}
      />

      {error && (
        <div className="editor-alert" role="alert">
          <AlertTriangle size={20} aria-hidden="true" />
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)}>Dismiss</button>
        </div>
      )}

      <main id="editor-content" ref={workspaceRef} tabIndex={-1} aria-label={KIDS_STEPS[project.currentStep]?.title} className={project.currentStep === 2 ? 'editor-workspace is-studio' : 'editor-workspace'}>
        {(project.currentStep === 0 || showBookSettings) && (
          <KidsProjectSetup
            project={project}
            config={config}
            characterBible={characterBible}
            vaultCharacters={vaultCharacters}
            onSaveVaultCharacter={onSaveVaultCharacter}
            onUpdateProject={updateProject}
            onUpdateConfig={handleUpdateConfig}
            onUpdateCharacterBible={(chars: CharacterBibleEntry[]) =>
              updateProject({ characterBible: chars })
            }
            onAuthorNameChange={handleAuthorNameChange}
            accountAuthorName={accountAuthorName}
            preferredLayoutMode={preferredLayoutMode}
            onPreferredLayoutModeChange={handlePreferredLayoutModeChange}
            showStory={project.currentStep === 0}
            showBookSettings={showBookSettings}
            onCloseBookSettings={() => {
              handleTitleBlur();
              setShowBookSettings(false);
            }}
            bookTitle={localTitle}
            onBookTitleChange={setLocalTitle}
            onBookTitleBlur={handleTitleBlur}
            storySourceId={storySourceId}
            storyNote={storyNote}
            onStoryNoteChange={updateStoryNote}
            onAddStoryNote={addStoryNote}
            onUpdateSources={updateSources}
            onReviewStoryboard={() => navigateStep(1)}
            onGenerateStoryboard={handleGenerateStoryboard}
            isGeneratingStoryboard={isGeneratingStoryboard}
            onError={setError}
          />
        )}

        {project.currentStep === 1 && (
          <KidsStoryboardBuilder
            outline={
              project.outline || {
                title: project.title,
                description: '',
                chapters: [],
              }
            }
            config={config}
            characterBible={characterBible}
            pages={picturePages}
            selectedPageId={selectedPageId}
            onSelectPage={selectPage}
            onUpdateOutline={handleUpdateOutline}
            onUpdateConfig={handleUpdateConfig}
            onUpdatePages={updateStoryboardPages}
            onRegenerateStoryboard={handleGenerateStoryboard}
            isRegenerating={isGeneratingStoryboard}
            onGenerateCover={handleGenerateCover}
            isGeneratingCover={isGeneratingCover}
            onContinueToStudio={() => updateProject({ currentStep: 2 })}
          />
        )}

        {project.currentStep === 2 && (
          <KidsBookStudio
            project={project}
            config={config}
            characterBible={characterBible}
            pages={picturePages}
            selectedPageId={selectedPageId}
            onSelectPage={selectPage}
            user={user}
            editPageRequest={editPageRequest}
            onEditRequestHandled={onEditRequestHandled}
            showExportModal={showExport}
            onCloseExport={() => setShowExport(false)}
            onOpenBookSettings={() => setShowBookSettings(true)}
            onOpenModels={onOpenModels}
            onPreviewBook={onPreviewBook}
            onUpdateProject={updateProject}
            onUpdateConfig={handleUpdateConfig}
            onPatchPage={patchPage}
            onGenerateCover={handleGenerateCover}
            isGeneratingCover={isGeneratingCover}
            onExportSaved={onExportSaved}
          />
        )}
      </main>
    </div>
  );
};
