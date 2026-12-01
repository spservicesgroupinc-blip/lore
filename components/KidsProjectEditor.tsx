import React, { useEffect, useState } from 'react';
import {
  BookOutline,
  BookProject,
  CharacterBibleEntry,
  ChildrensConfig,
  CloudExportRecord,
  PicturePage,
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
import { EditorChrome } from './EditorChrome';
import {
  AlertTriangle,
  BookOpen,
  Palette,
  Sparkles,
} from 'lucide-react';

interface KidsProjectEditorProps {
  project: BookProject;
  onUpdateProject: (project: BookProject) => void;
  onBack: () => void;
  user?: User;
  onOpenModels?: () => void;
  vaultCharacters?: VaultCharacter[];
  onSaveVaultCharacter?: (character: VaultCharacter) => void;
  onExportSaved?: (record: CloudExportRecord) => void;
}

const KIDS_STEPS = [
  { id: 0, title: 'Story setup', shortTitle: 'Story', icon: Sparkles },
  { id: 1, title: 'Review storyboard', shortTitle: 'Review', icon: BookOpen },
  { id: 2, title: 'Illustrate & export', shortTitle: 'Studio', icon: Palette },
];

const generateId = () => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
};

export const KidsProjectEditor: React.FC<KidsProjectEditorProps> = ({
  project,
  onUpdateProject,
  onBack,
  user,
  onOpenModels,
  vaultCharacters = [],
  onSaveVaultCharacter,
  onExportSaved,
}) => {
  const [localTitle, setLocalTitle] = useState(project.title);
  const [isGeneratingStoryboard, setIsGeneratingStoryboard] = useState(false);
  const [isGeneratingCover, setIsGeneratingCover] = useState(false);
  const [preferredLayoutMode, setPreferredLayoutMode] = useState<
    'facing' | 'full-bleed'
  >(() => project.picturePages?.some((page) => page.layout === 'facing-text-left-art-right') ? 'facing' : 'full-bleed');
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

  const updateProject = (updates: Partial<BookProject>) => {
    onUpdateProject({
      ...project,
      bookType: 'childrens',
      childrensConfig: config,
      ...updates,
      lastModified: Date.now(),
    });
  };

  const handleUpdateConfig = (updates: Partial<ChildrensConfig>) => {
    updateProject({
      childrensConfig: {
        ...config,
        ...updates,
        typography: updates.typography
          ? { ...config.typography, ...updates.typography }
          : config.typography,
      },
    });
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
      updateProject({
        title: localTitle,
        outline: project.outline
          ? { ...project.outline, title: localTitle }
          : project.outline,
      });
    }
  };

  const handleGenerateStoryboard = async () => {
    if (project.sources.length === 0) return;
    if (picturePages.length > 0) {
      const confirmed = window.confirm(
        'Regenerate the entire storyboard? This replaces all page text, illustration prompts, character assignments, layouts, and generated artwork. Your cover image will be kept.'
      );
      if (!confirmed) return;
    }
    setIsGeneratingStoryboard(true);
    setError(null);
    try {
      const result = await generateChildrensStoryboard(
        project.sources,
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
        imageStatus: 'idle',
      }));

      const nextOutline: BookOutline = {
        title: result.title || project.title,
        description: result.description || '',
        chapters: newPages.map((p) => ({
          chapterNumber: p.pageNumber,
          title: `Page ${p.pageNumber}`,
          summary: p.storyText,
        })),
        coverImage: project.outline?.coverImage,
      };

      updateProject({
        title: nextOutline.title,
        outline: nextOutline,
        picturePages: newPages,
        childrensConfig: {
          ...config,
          dedication: result.dedication || config.dedication || '',
        },
        currentStep: 1,
      });
      setLocalTitle(nextOutline.title);
    } catch (e: any) {
      setError(e?.message || 'Failed to generate storyboard.');
    } finally {
      setIsGeneratingStoryboard(false);
    }
  };

  const handleGenerateCover = async () => {
    if (!project.outline) return;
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

      updateProject({
        outline: {
          ...project.outline,
          coverImage: compressed,
        },
      });
    } catch (e: any) {
      setError(e?.message || 'Failed to generate cover art.');
    } finally {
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
    setLocalTitle(updatedOutline.title);
    updateProject({
      title: updatedOutline.title,
      outline: updatedOutline,
    });
  };

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [project.id, project.currentStep]);

  return (
    <div className="lore-editor">
      <EditorChrome
        title={localTitle}
        onTitleChange={setLocalTitle}
        onTitleBlur={handleTitleBlur}
        onBack={onBack}
        onOpenModels={onOpenModels}
        modelName={project.currentStep === 2 ? activeImagePreset.name : activeWritingPreset.name}
        stages={KIDS_STEPS}
        currentStage={project.currentStep}
        isStageReady={(stage) => stage > 0 && picturePages.length > 0}
        onStageChange={navigateStep}
      />

      {error && (
        <div className="editor-alert" role="alert">
          <AlertTriangle size={20} aria-hidden="true" />
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)}>Dismiss</button>
        </div>
      )}

      <main className={`editor-workspace ${project.currentStep === 2 ? 'is-studio' : 'has-stage-action'}`}>
        {project.currentStep === 0 && (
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
            onPreferredLayoutModeChange={setPreferredLayoutMode}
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
            authorName={effectiveAuthorName}
            onAuthorNameChange={handleAuthorNameChange}
            onUpdateOutline={handleUpdateOutline}
            onUpdateConfig={handleUpdateConfig}
            onUpdatePages={(nextPages) =>
              updateProject({ picturePages: nextPages })
            }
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
            user={user}
            onUpdateProject={updateProject}
            onUpdateConfig={handleUpdateConfig}
            onUpdatePages={(nextPages) =>
              updateProject({ picturePages: nextPages })
            }
            onGenerateCover={handleGenerateCover}
            isGeneratingCover={isGeneratingCover}
            onExportSaved={onExportSaved}
          />
        )}
      </main>
    </div>
  );
};
