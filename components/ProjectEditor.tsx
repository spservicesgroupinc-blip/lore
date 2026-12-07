
import React, { useState, useEffect, useRef } from 'react';
import { usePhoneLayout } from '../hooks/usePhoneLayout';
import { BookProject, BookOutline, ChapterContent, CloudExportRecord, ManuscriptDirection, WritingStyle, User } from '../types';
import { generateOutline, generateImage } from '../services/ai';
import { getUserDefaultAuthorName } from '../services/cloud';
import { getManuscriptChapters, getManuscriptReadiness, getSampleChapter } from '../services/manuscript';
import {
  ModelPreferences,
  ModelPreferencesService,
  findPreset,
  getPresetsForTask,
} from '../services/models';
import { SourceInput } from './SourceInput';
import { OutlineBuilder } from './OutlineBuilder';
import { ManuscriptDirectionPanel } from './ManuscriptDirectionPanel';
import { useConfirmation } from './ActionConfirmation';
import { BookReader } from './BookReader';
import { EditorChrome, EditorOptions } from './EditorChrome';
import { AlertTriangle, ArrowRight, BookOpen, FileAudio, Loader2, PenTool } from 'lucide-react';

interface ProjectEditorProps {
  project: BookProject;
  onPatchProject: (projectId: string, updater: (project: BookProject) => BookProject) => void;
  onBack: () => void;
  onStartGeneration: (style: WritingStyle, chapterNumber?: number, asSample?: boolean) => void;
  isGeneratingGlobal: boolean;
  isGenerationBusy: boolean;
  navigationGuard: React.RefObject<((proceed: () => void, stay?: () => void) => void) | null>;
  user?: User;
  onOpenModels?: () => void;
  onOpenSalesReel: () => void;
  onPhoneExport?: () => void;
  phoneChapterPositions?: Map<string, number>;
  onExportSaved?: (record: CloudExportRecord) => void;
}

const STEPS = [
  { id: 0, title: 'Materials', icon: FileAudio },
  { id: 1, title: 'Outline', icon: BookOpen },
  { id: 2, title: 'Manuscript', icon: PenTool },
];

const WRITING_STYLES: {id: WritingStyle, name: string, description: string}[] = [
  { id: 'standard', name: 'Balanced', description: 'Clear, engaging, and professional.' },
  { id: 'literary', name: 'Literary', description: 'Rich descriptions, metaphoric, and elevated prose.' },
  { id: 'humorous', name: 'Witty', description: 'Light-hearted, clever, and entertaining.' },
  { id: 'sarcastic', name: 'Edgy', description: 'Sharp wit, heavy sarcasm, and adult humor.' },
  { id: 'technical', name: 'Technical', description: 'Precise, factual, and educational.' },
  { id: 'simple', name: 'Accessible', description: 'Easy to read, simple vocabulary, direct.' },
];

export const ProjectEditor: React.FC<ProjectEditorProps> = ({ 
  project, 
  onPatchProject,
  onBack,
  onStartGeneration,
  isGeneratingGlobal,
  isGenerationBusy,
  navigationGuard,
  user,
  onOpenModels,
  onOpenSalesReel,
  onPhoneExport,
  phoneChapterPositions,
  onExportSaved
}) => {
  const phone = usePhoneLayout();
  const confirm = useConfirmation();
  const [pendingAction, setPendingAction] = useState<'outline' | 'cover' | null>(null);
  const pendingActionRef = useRef(false);
  const [localTitle, setLocalTitle] = useState(project.title);
  const [selectedStyle, setSelectedStyle] = useState<WritingStyle>(
    project.writingStyle || 'standard'
  );
  const [error, setError] = useState<string | null>(null);
  const [modelPrefs, setModelPrefs] = useState<ModelPreferences>(() =>
    ModelPreferencesService.getPreferences()
  );

  useEffect(() => {
    return ModelPreferencesService.subscribe(setModelPrefs);
  }, []);

  const activeWritingPreset = findPreset('writing', modelPrefs.writing);
  const writingPresets = getPresetsForTask('writing');

  // Sync title & writing style if project changes externally
  useEffect(() => {
    setLocalTitle(project.title);
  }, [project.id, project.title]);

  useEffect(() => {
    setSelectedStyle(project.writingStyle || 'standard');
  }, [project.id, project.writingStyle]);

  const updateProject = (updates: Partial<BookProject>) => {
    onPatchProject(project.id, latest => ({ ...latest, ...updates }));
  };

  const requestNavigation = (proceed: () => void) => {
    if (navigationGuard.current) navigationGuard.current(proceed);
    else proceed();
  };

  const handleTitleBlur = () => {
     if (localTitle !== project.title) {
       onPatchProject(project.id, latest => ({
         ...latest,
         title: localTitle,
         outline: latest.outline ? { ...latest.outline, title: localTitle } : latest.outline,
       }));
     }
  };

  const handleCreateOutline = async (event: React.MouseEvent<HTMLButtonElement>) => {
    if (project.sources.length === 0 || sourcesPending || pendingActionRef.current || isGeneratingGlobal) return;
    if (project.outline) {
      event.currentTarget.focus({ preventScroll: true });
      const approved = await confirm({
        title: 'Regenerate outline?',
        description: `Lore will replace the outline for “${localTitle.trim() || project.title}” and clear its writing answers, cover artwork, and chapter drafts when generation succeeds.`,
        action: 'Regenerate outline',
        swipe: 'Swipe to regenerate outline',
      });
      if (!approved || pendingActionRef.current) return;
    }
    pendingActionRef.current = true;
    setPendingAction('outline');
    setError(null);
    try {
      const generatedOutline = await generateOutline(project.sources, {
        customInstruction: project.customInstruction, style: selectedStyle,
      });
      updateProject({
        outline: generatedOutline,
        chapters: [],
        manuscriptDirection: undefined,
        manuscriptSampleChapter: undefined,
        currentStep: 1,
        title: generatedOutline.title
      });
      setLocalTitle(generatedOutline.title);
    } catch (e: any) {
      setError(e.message || "Failed to generate outline.");
    } finally {
      pendingActionRef.current = false;
      setPendingAction(null);
    }
  };

  const accountAuthorName = getUserDefaultAuthorName(user);
  const effectiveAuthorName = project.authorName !== undefined ? project.authorName : accountAuthorName;

  const handleAuthorNameChange = (name: string) => {
    localStorage.setItem('lore_author_name', name);
    updateProject({ authorName: name });
  };

  const handleGenerateCover = async () => {
    if (!project.outline || pendingActionRef.current) return;
    pendingActionRef.current = true;
    setPendingAction('cover');
    setError(null);
    try {
      const trimmedAuthor = (effectiveAuthorName || '').trim();
      const authorInstruction = trimmedAuthor
        ? `Author / Writer Credit: Place the author's name "${trimmedAuthor}" cleanly at the bottom center of the cover (e.g., "BY ${trimmedAuthor.toUpperCase()}" or "${trimmedAuthor}") in legible, balanced typography matching the cover style. Spell "${trimmedAuthor}" with exact accuracy.`
        : `Do NOT invent or add any placeholder author name.`;

      const prompt = `Create a flat 2D front cover design for a book titled "${project.outline.title}". 
      Description: ${project.outline.description}. 
      Style: Minimalist, modern, striking typography, best-selling aesthetic.
      ${authorInstruction}
      IMPORTANT: This must be a flat, rectangular 2D image suitable for printing. Do NOT render a 3D book object, do NOT show a book spine, and do NOT place the book on a table or background surface. Just the artwork itself.`;
      
      handleCoverImage(await generateImage(prompt, '3:4'), project.outline.coverImage);
    } catch (e: any) {
      console.error("Cover generation failed", e);
      setError("Failed to generate cover image. " + e.message);
    } finally {
      pendingActionRef.current = false;
      setPendingAction(null);
    }
  };

  const handleCoverImage = (image: string, previousImage?: string) => {
    onPatchProject(project.id, latest => latest.outline && latest.outline.coverImage === previousImage ? {
      ...latest, outline: { ...latest.outline, coverImage: image },
    } : latest);
  };

  const handleSaveDetails = (title: string, description: string, authorName: string) => {
    localStorage.setItem('lore_author_name', authorName);
    setLocalTitle(title);
    onPatchProject(project.id, latest => latest.outline ? {
      ...latest, title, authorName, outline: { ...latest.outline, title, description },
    } : latest);
  };

  const handleUpdateOutline = (updatedOutline: BookOutline, deletedChapter?: number) => {
    onPatchProject(project.id, latest => {
      if (!latest.outline) return latest;
      const chapterNumbers = new Map(latest.outline.chapters
        .filter(chapter => chapter.chapterNumber !== deletedChapter)
        .map((chapter, index) => [chapter.chapterNumber, updatedOutline.chapters[index]]));
      const chapters = latest.chapters.flatMap(chapter => {
        if (chapter.chapterNumber === deletedChapter) return [];
        const updated = chapterNumbers.get(chapter.chapterNumber);
        return updated ? [{ ...chapter, chapterNumber: updated.chapterNumber, title: updated.title }] : [chapter];
      });
      const sampleChapter = latest.manuscriptSampleChapter;
      const manuscriptSampleChapter = sampleChapter === undefined ? undefined : chapterNumbers.get(sampleChapter)?.chapterNumber;
      return { ...latest, chapters, manuscriptSampleChapter, outline: { ...latest.outline, chapters: updatedOutline.chapters } };
    });
  };

  const handleChapterUpdate = (chapterNumber: number, changes: Partial<ChapterContent>, expectedTitle?: string) => {
    onPatchProject(project.id, latest => ({
      ...latest,
      chapters: getManuscriptChapters(latest).map(chapter => chapter.chapterNumber === chapterNumber
        && (expectedTitle === undefined || chapter.title === expectedTitle) ? { ...chapter, ...changes } : chapter),
    }));
  };

  const handleSaveWritingDirection = (manuscriptDirection: ManuscriptDirection) => {
    const outline = project.outline;
    onPatchProject(project.id, latest => {
      if (!outline || latest.outline?.chapters !== outline.chapters || latest.outline.title !== outline.title
        || latest.outline.description !== outline.description || latest.sources !== project.sources
        || latest.customInstruction !== project.customInstruction || latest.writingStyle !== project.writingStyle) return latest;
      return { ...latest, manuscriptDirection };
    });
  };

  const navigateStep = (step: number) => {
    if (step === project.currentStep) return;
    if (step === 0 || (step === 1 && project.outline) || (step === 2 && project.outline && project.chapters.length > 0)) {
      requestNavigation(() => updateProject({ currentStep: step }));
    }
  };

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [project.id, project.currentStep]);

  const sourcesPending = project.sources.some((source) => source.isProcessing);
  const writingStyle = WRITING_STYLES.find(({ id }) => id === selectedStyle);
  const manuscriptReady = getManuscriptReadiness(project).ready;
  const sampleChapter = getSampleChapter(project);

  return (
    <div className="lore-editor" data-kind="manuscript">
      <EditorChrome
        title={localTitle}
        kind="manuscript"
        onTitleChange={setLocalTitle}
        onTitleBlur={handleTitleBlur}
        onBack={() => requestNavigation(onBack)}
        onOpenModels={onOpenModels}
        onOpenExport={project.currentStep === 2 ? onPhoneExport : undefined}
        modelName={activeWritingPreset.name}
        stages={STEPS}
        currentStage={project.currentStep}
        isStageReady={(stage) => (stage === 1 && !!project.outline) || (stage === 2 && !!project.outline && project.chapters.length > 0)}
        isStageComplete={(stage) => stage === 0 ? project.sources.length > 0 && !sourcesPending
          : stage === 1 ? Boolean(project.outline?.chapters.length) : manuscriptReady}
        onStageChange={navigateStep}
      />

      {error && (
        <div className="editor-alert" role="alert">
          <AlertTriangle size={20} aria-hidden="true" />
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)}>Dismiss</button>
        </div>
      )}

      <main id="editor-content" className={project.currentStep === 2 ? 'editor-workspace is-studio' : 'editor-workspace mobile-action-content'}>
        {project.currentStep === 0 && (
          <div className="editor-source-stage print:hidden no-print">
            <section className="editor-compose-card">
              <div className="editor-heading">
                <h1>Source material</h1>
                <p>Add notes, recordings, and research for your book.</p>
              </div>
              <SourceInput sources={project.sources} onUpdate={(sources) => updateProject({ sources })} />
            </section>

            <details className="editor-source-options manuscript-book-settings" open={phone ? undefined : true}>
              {phone ? <summary>Book settings</summary> : <summary className="phone-only">Book preferences</summary>}
              {!phone && <h2>Book preferences</h2>}
              <EditorOptions title="Author byline" summary={effectiveAuthorName || 'Optional'}>
                <label className="sr-only" htmlFor="editor-author-name">Author byline</label>
                <input
                  id="editor-author-name"
                  type="text"
                  value={effectiveAuthorName}
                  onChange={(event) => handleAuthorNameChange(event.target.value)}
                  placeholder={accountAuthorName || 'Name or pen name'}
                  className="editor-input"
                />
                <p className="editor-field-help">Appears on your book cover and exported title pages.</p>
                {accountAuthorName && effectiveAuthorName.trim() !== accountAuthorName && (
                  <button type="button" className="editor-link" onClick={() => handleAuthorNameChange(accountAuthorName)}>
                    Use account name ({accountAuthorName})
                  </button>
                )}
              </EditorOptions>

              <EditorOptions title="Writing style" summary={writingStyle?.name}>
                <label className="sr-only" htmlFor="editor-writing-style">Writing style</label>
                <select
                  id="editor-writing-style"
                  className="editor-input"
                  value={selectedStyle}
                  onChange={(event) => {
                    const style = event.target.value as WritingStyle;
                    setSelectedStyle(style);
                    updateProject({ writingStyle: style });
                  }}
                >
                  {WRITING_STYLES.map((style) => <option key={style.id} value={style.id}>{style.name}</option>)}
                </select>
                <p className="editor-field-help">{writingStyle?.description}</p>
              </EditorOptions>

              <EditorOptions title="Writing model" summary={activeWritingPreset.name}>
                <label className="sr-only" htmlFor="editor-writing-model">Writing model</label>
                <select
                  id="editor-writing-model"
                  className="editor-input"
                  value={modelPrefs.writing}
                  onChange={(event) => ModelPreferencesService.savePreferences({ writing: event.target.value })}
                >
                  {writingPresets.map((preset) => (
                    <option key={preset.id} value={preset.id}>{preset.name}{preset.badge ? ` · ${preset.badge}` : ''}</option>
                  ))}
                </select>
                <p className="editor-field-help">{activeWritingPreset.description}</p>
                <p className="editor-field-help">{activeWritingPreset.pricing.label}</p>
                {onOpenModels && <button type="button" className="editor-link" onClick={onOpenModels}>Configure all AI roles</button>}
              </EditorOptions>

              <EditorOptions title="Special instructions" summary={project.customInstruction ? 'Added' : 'Optional'}>
                <label className="sr-only" htmlFor="editor-instructions">Special instructions</label>
                <textarea
                  id="editor-instructions"
                  value={project.customInstruction || ''}
                  onChange={(event) => updateProject({ customInstruction: event.target.value })}
                  className="editor-input"
                  placeholder="Topics to emphasize, pacing, or anything to avoid"
                  rows={4}
                />
              </EditorOptions>
            </details>
            <div className="editor-stage-action mobile-action-bar">
              <button
                type="button"
                className="editor-primary"
                onClick={handleCreateOutline}
                disabled={project.sources.length === 0 || Boolean(pendingAction) || sourcesPending || isGeneratingGlobal}
              >
                {pendingAction === 'outline' ? <Loader2 size={17} className="animate-spin motion-reduce:animate-none" /> : null}
                {pendingAction === 'outline' ? 'Generating outline…' : 'Generate outline'}
                {pendingAction !== 'outline' && <ArrowRight size={17} aria-hidden="true" />}
              </button>
              {project.sources.length === 0 ? <p>Add a source to generate your outline.</p> : sourcesPending ? <p>Waiting for your sources to finish processing.</p> : null}
            </div>
          </div>
        )}

        {project.currentStep === 1 && project.outline && (
          <div className="print:hidden no-print">
            <OutlineBuilder
              outline={project.outline}
              pendingAction={pendingAction}
              isWriting={isGeneratingGlobal}
              canRegenerate={project.sources.length > 0 && !sourcesPending}
              onRegenerate={handleCreateOutline}
              onGenerateCover={handleGenerateCover}
              onUpdateOutline={handleUpdateOutline}
              authorName={effectiveAuthorName}
              onSaveDetails={handleSaveDetails}
              writingDirection={project.outline.chapters.length > 0 && (
                <ManuscriptDirectionPanel project={project} disabled={sourcesPending || pendingAction === 'outline' || isGeneratingGlobal}
                  onSave={handleSaveWritingDirection} />
              )}
            />
            <div className="editor-stage-action mobile-action-bar manuscript-stage-actions">
              {sampleChapter && (
                <button type="button" className="editor-primary" disabled={pendingAction === 'outline' || isGenerationBusy || sourcesPending}
                  onClick={() => onStartGeneration(selectedStyle, sampleChapter.chapterNumber, true)}>
                  Draft one chapter first
                </button>
              )}
              <button
                type="button"
                className={sampleChapter ? 'editor-tool-button' : 'editor-primary'}
                disabled={pendingAction === 'outline' || (!project.chapters.length && (isGenerationBusy || sourcesPending || !project.outline.chapters.length))}
                onClick={() => project.chapters.length ? updateProject({ currentStep: 2 }) : onStartGeneration(selectedStyle)}
              >
                {project.chapters.length > 0 ? 'Continue manuscript' : 'Draft whole book'}
                <ArrowRight size={17} aria-hidden="true" />
              </button>
              {!project.outline.chapters.length && !project.chapters.length && <p>Add a chapter to start your manuscript.</p>}
            </div>
          </div>
        )}

        {project.currentStep === 2 && project.outline && (
          <BookReader 
            key={project.id}
            projectId={project.id}
            manuscriptProject={project}
            outline={project.outline} 
            sampleChapterNumber={project.manuscriptSampleChapter}
            chapters={project.chapters.length ? getManuscriptChapters(project) : project.chapters}
            selectedVoice={project.audioVoice || 'Kore'}
            onVoiceChange={(voice) => updateProject({ audioVoice: voice })}
            onChapterUpdate={handleChapterUpdate}
            onUpdateCover={handleCoverImage}
            onRetry={(chapterNumber) => onStartGeneration(selectedStyle, chapterNumber)}
            isWriting={isGeneratingGlobal}
            isGenerationBusy={isGenerationBusy || pendingAction === 'outline'}
            navigationGuard={navigationGuard}
            onOpenModels={onOpenModels}
            onOpenSalesReel={onOpenSalesReel}
            phoneChapterPositions={phoneChapterPositions}
            user={user}
            authorName={effectiveAuthorName}
            onAuthorNameChange={handleAuthorNameChange}
            onExportSaved={onExportSaved}
          />
        )}

      </main>
    </div>
  );
};
