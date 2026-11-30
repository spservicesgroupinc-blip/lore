
import React, { useState, useEffect } from 'react';
import { BookProject, BookOutline, CloudExportRecord, WritingStyle, User } from '../types';
import { generateOutline, generateImage } from '../services/ai';
import { getUserDefaultAuthorName } from '../services/cloud';
import {
  ModelPreferences,
  ModelPreferencesService,
  findPreset,
  getPresetsForTask,
} from '../services/models';
import { SourceInput } from './SourceInput';
import { OutlineBuilder } from './OutlineBuilder';
import { BookReader } from './BookReader';
import { EditorChrome, EditorOptions } from './EditorChrome';
import { AlertTriangle, ArrowRight, BookOpen, FileAudio, Loader2, PenTool } from 'lucide-react';

interface ProjectEditorProps {
  project: BookProject;
  onUpdateProject: (project: BookProject) => void;
  onBack: () => void;
  onStartGeneration: (style: WritingStyle) => void;
  isGeneratingGlobal: boolean;
  user?: User;
  onOpenModels?: () => void;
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
  onUpdateProject, 
  onBack,
  onStartGeneration,
  isGeneratingGlobal,
  user,
  onOpenModels,
  onExportSaved
}) => {
  const [isProcessing, setIsProcessing] = useState(false);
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

  // Auto-start generation when entering Step 2 if chapters are empty or missing
  useEffect(() => {
    if (project.currentStep === 2 && project.outline) {
       const needsGeneration = project.chapters.length === 0 || project.chapters.length < project.outline.chapters.length;
       
       if (needsGeneration && !isProcessing && !isGeneratingGlobal && !error) {
         onStartGeneration(selectedStyle);
       }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.currentStep, project.outline]);

  const updateProject = (updates: Partial<BookProject>) => {
    onUpdateProject({
      ...project,
      ...updates,
      lastModified: Date.now()
    });
  };

  const handleTitleBlur = () => {
     if (localTitle !== project.title) {
       updateProject({ title: localTitle });
     }
  };

  const handleCreateOutline = async () => {
    if (project.sources.length === 0) return;
    setIsProcessing(true);
    setError(null);
    try {
      const generatedOutline = await generateOutline(project.sources, project.customInstruction);
      updateProject({
        outline: generatedOutline,
        chapters: [],
        currentStep: 1,
        title: generatedOutline.title
      });
      setLocalTitle(generatedOutline.title);
    } catch (e: any) {
      setError(e.message || "Failed to generate outline.");
    } finally {
      setIsProcessing(false);
    }
  };

  const accountAuthorName = getUserDefaultAuthorName(user);
  const effectiveAuthorName = project.authorName !== undefined ? project.authorName : accountAuthorName;

  const handleAuthorNameChange = (name: string) => {
    localStorage.setItem('lore_author_name', name);
    updateProject({ authorName: name });
  };

  const handleGenerateCover = async () => {
    if (!project.outline) return;
    setIsProcessing(true);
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
      
      const base64Image = await generateImage(prompt, '3:4'); 
      updateProject({
        outline: {
          ...project.outline,
          coverImage: base64Image
        }
      });
    } catch (e: any) {
      console.error("Cover generation failed", e);
      setError("Failed to generate cover image. " + e.message);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleUpdateOutline = (updatedOutline: BookOutline) => {
    updateProject({ outline: updatedOutline });
  };

  const navigateStep = (step: number) => {
    if (step <= project.currentStep) {
      updateProject({ currentStep: step });
    } else {
      if (step === 1 && project.outline) updateProject({ currentStep: 1 });
      if (step === 2 && project.outline && project.chapters.length > 0) updateProject({ currentStep: 2 });
    }
  };

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [project.id, project.currentStep]);

  const sourcesPending = project.sources.some((source) => source.isProcessing);
  const writingStyle = WRITING_STYLES.find(({ id }) => id === selectedStyle);

  return (
    <div className="lore-editor">
      <EditorChrome
        title={localTitle}
        onTitleChange={setLocalTitle}
        onTitleBlur={handleTitleBlur}
        onBack={onBack}
        onOpenModels={onOpenModels}
        modelName={activeWritingPreset.name}
        stages={STEPS}
        currentStage={project.currentStep}
        isStageReady={(stage) => (stage === 1 && !!project.outline) || (stage === 2 && !!project.outline && project.chapters.length > 0)}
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
          <div className="editor-source-stage print:hidden no-print">
            <section>
              <div className="editor-heading">
                <h1>Source material</h1>
                <p>Add notes, recordings, and research for your book.</p>
              </div>
              <SourceInput sources={project.sources} onUpdate={(sources) => updateProject({ sources })} />
            </section>

            <aside className="editor-source-options" aria-label="Book preferences">
              <h2>Book preferences</h2>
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
            </aside>
            <div className="editor-stage-action">
              <button
                type="button"
                className="editor-primary"
                onClick={handleCreateOutline}
                disabled={project.sources.length === 0 || isProcessing || sourcesPending}
              >
                {isProcessing ? <Loader2 size={17} className="animate-spin" /> : null}
                {isProcessing ? 'Generating outline…' : 'Generate outline'}
                {!isProcessing && <ArrowRight size={17} aria-hidden="true" />}
              </button>
              {project.sources.length === 0 ? <p>Add a source to generate your outline.</p> : sourcesPending ? <p>Waiting for your sources to finish processing.</p> : null}
            </div>
          </div>
        )}

        {project.currentStep === 1 && project.outline && (
          <div className="print:hidden no-print">
            <OutlineBuilder
              outline={project.outline}
              isGenerating={isProcessing && !project.outline}
              onRegenerate={handleCreateOutline}
              onGenerateCover={handleGenerateCover}
              onUpdateOutline={handleUpdateOutline}
              authorName={effectiveAuthorName}
              onAuthorNameChange={handleAuthorNameChange}
            />
            <div className="editor-stage-action">
              <button type="button" onClick={() => updateProject({ currentStep: 2 })} className="editor-primary">
                {project.chapters.length > 0 ? 'Continue manuscript' : 'Start manuscript'}
                <ArrowRight size={17} aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {project.currentStep === 2 && project.outline && (
          <BookReader 
            projectId={project.id}
            outline={project.outline} 
            chapters={project.chapters} 
            selectedVoice={project.audioVoice || 'Kore'}
            onVoiceChange={(voice) => updateProject({ audioVoice: voice })}
            onChapterUpdate={(updatedChapter) => {
               const newChapters = project.chapters.map(c => c.chapterNumber === updatedChapter.chapterNumber ? updatedChapter : c);
               updateProject({ chapters: newChapters });
            }}
            onUpdateOutline={handleUpdateOutline}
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
