import type { BookProject, PictureBookBuild, PicturePage } from '../types';
import { SourceType } from '../types';
import { generateChildrensStoryboard, generateImageWithMeta, shouldPauseAiBatch } from './ai';
import { collectOrderedReferencesForPage } from './characterVault';
import { generateBookCovers } from './covers';
import { composePageIllustrationPrompt, compressImageBase64, createDefaultChildrensConfig, getTrimSpec } from './kidsPresets';

export function isPictureBookBuilding(build?: PictureBookBuild): boolean {
  return build?.phase === 'writing' || build?.phase === 'cover' || build?.phase === 'illustrating';
}

export function canPreviewPictureBook(project: BookProject): boolean {
  return project.bookType === 'childrens' && Boolean(project.outline?.coverImage && project.picturePages?.length) &&
    Boolean(project.picturePages?.every((page) => page.imageBase64 && page.storyText.trim()));
}

export function getStoryPageTarget(project: BookProject): number {
  const slots = createDefaultChildrensConfig(project.childrensConfig).targetPageCount - 4;
  return project.pictureBookLayoutMode === 'facing' ? Math.max(2, Math.floor(slots / 2)) : slots;
}

export function getPictureBookBuildProgress(project: BookProject) {
  const build = project.pictureBookBuild;
  const pages = project.picturePages ?? [];
  const illustrated = pages.filter((page) => Boolean(page.imageBase64)).length;
  const target = pages.length || getStoryPageTarget(project);
  const completed = (pages.length ? 1 : 0) + Number(Boolean(project.outline?.coverImage))
    + Number(Boolean(project.outline?.backCoverImage)) + illustrated;
  const label = build?.phase === 'writing' ? 'Writing story…'
    : build?.phase === 'cover' ? 'Illustrating the covers…'
    : build?.phase === 'illustrating' && build.pageNumber ? `Illustrating page ${build.pageNumber} of ${target}`
    : build?.phase === 'illustrating' ? 'Preparing page illustrations…'
    : build?.phase === 'ready' ? 'Your book is ready!'
    : 'Some parts need another try';
  return { label, illustrated, target, completed, total: target + 3 };
}

export function preparePictureBookRetry(project: BookProject): BookProject {
  const pages = project.picturePages ?? [];
  return {
    ...project,
    picturePages: pages.map((page) => page.imageStatus === 'error' || page.imageStatus === 'generating'
      ? { ...page, imageStatus: page.imageBase64 ? 'done' : 'idle', errorMessage: undefined }
      : page),
    pictureBookBuild: { phase: !pages.length ? 'writing'
      : project.outline?.coverImage && project.outline.backCoverImage ? 'illustrating' : 'cover' },
  };
}

const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Try again.';

async function retryOnce<T>(work: () => Promise<T>, isActive: () => boolean): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!isActive()) throw error;
    // The API has already tried compatible models for provider failures.
    if (typeof (error as { status?: number } | null)?.status === 'number') throw error;
    await new Promise((resolve) => setTimeout(resolve, 1200));
    if (!isActive()) throw error;
    return work();
  }
}

export async function runPictureBookBuild(
  initial: BookProject,
  persist: (project: BookProject) => Promise<void>,
  isActive: () => boolean,
): Promise<BookProject> {
  let current = initial;
  const save = async (patch: Partial<BookProject>) => {
    if (!isActive()) return;
    const next = { ...current, ...patch, lastModified: Math.max(Date.now(), current.lastModified + 1) };
    await persist(next);
    current = next;
  };
  const config = createDefaultChildrensConfig(initial.childrensConfig);
  const characters = initial.characterBible ?? [];
  const preferredLayoutMode: 'facing' | 'full-bleed' =
    initial.pictureBookLayoutMode === 'facing' ? 'facing' : 'full-bleed';
  const sources = initial.sources.filter((source) => !source.isProcessing && (
    source.type === SourceType.TEXT ? source.content.trim()
      : source.type === SourceType.AUDIO ? source.transcription?.trim() || source.rawTranscript?.trim()
      : source.content
  ));
  const { aspectRatio } = getTrimSpec(config.trimSize);

  if (!current.picturePages?.length && isActive()) {
    await save({ pictureBookBuild: { phase: 'writing' } });
    let result: Awaited<ReturnType<typeof generateChildrensStoryboard>>;
    try {
      result = await retryOnce(async () => {
        const storyboard = await generateChildrensStoryboard(sources, config, characters, initial.customInstruction, preferredLayoutMode);
        if (!Array.isArray(storyboard?.pages) || storyboard.pages.length !== getStoryPageTarget(initial) ||
            storyboard.pages.some((page) => !page.storyText?.trim() || !page.illustrationPrompt?.trim())) {
          throw new Error('The writing model returned an incomplete storyboard. Retry to write the full book.');
        }
        return storyboard;
      }, isActive);
    } catch (error) {
      await save({ pictureBookBuild: { phase: 'needs-attention', error: errorMessage(error) } });
      return current;
    }
    const pages: PicturePage[] = result.pages.map((page, index) => ({
      ...page, id: crypto.randomUUID(), pageNumber: index + 1, imageStatus: 'idle',
      layoutOverride: preferredLayoutMode === 'facing' || undefined,
    }));
    const title = result.title || initial.title;
    await save({
      title,
      outline: {
        title,
        description: result.description,
        chapters: pages.map((page) => ({ chapterNumber: page.pageNumber, title: `Page ${page.pageNumber}`, summary: page.storyText })),
      },
      childrensConfig: { ...config, dedication: config.dedication || result.dedication },
      picturePages: pages,
      characterBible: [...characters, ...(result.newCharacters ?? [])],
      pictureBookBuild: { phase: 'cover' },
    });
  }

  if (!isActive() || !current.outline) return current;
  let coverError = current.pictureBookBuild?.coverError;
  const generateArt = async (prompt: string, references: {
    referenceImages: string[];
    referenceLabels: string[];
  }) => retryOnce(async () => {
    const { image } = await generateImageWithMeta(prompt, aspectRatio, {
      mode: 'childrens-illustration', referenceImages: references.referenceImages, referenceLabels: references.referenceLabels,
    });
    if (!image) throw new Error('The illustration model returned no artwork.');
    return compressImageBase64(image, 1800, 0.92);
  }, isActive);

  if ((!current.outline.coverImage || !current.outline.backCoverImage) && !coverError) {
    const outline = current.outline;
    await save({ pictureBookBuild: { phase: 'cover' } });
    try {
      const covers = await generateBookCovers(current, {
        backOnly: Boolean(outline.coverImage),
        onFrontReady: (coverImage) => save({ outline: { ...outline, coverImage } }),
        generate: (...args) => retryOnce(() => {
          if (!isActive()) throw new Error('Book generation stopped.');
          return generateImageWithMeta(...args);
        }, isActive),
      });
      await save({ outline: { ...outline, ...covers }, pictureBookBuild: { phase: 'illustrating' } });
    } catch (error) {
      coverError = errorMessage(error);
      if (shouldPauseAiBatch(error)) {
        await save({ pictureBookBuild: { phase: 'needs-attention', coverError, error: coverError } });
        return current;
      }
      await save({ pictureBookBuild: { phase: 'illustrating', coverError } });
    }
  }

  const updatePage = (pageId: string, patch: Partial<PicturePage>) =>
    (current.picturePages ?? []).map((page) => page.id === pageId ? { ...page, ...patch } : page);
  for (const page of current.picturePages ?? []) {
    if (!isActive()) return current;
    if (page.imageBase64 || page.imageStatus === 'error') continue;
    await save({
      picturePages: updatePage(page.id, { imageStatus: 'generating' }),
      pictureBookBuild: { phase: 'illustrating', pageNumber: page.pageNumber, coverError },
    });
    const cast = current.characterBible ?? [];
    const references = collectOrderedReferencesForPage(page, cast, sources, current);
    const prompt = composePageIllustrationPrompt(page, config, cast, undefined, references.referenceLabels, references.charRefIndexMap);
    let artwork: string;
    try {
      artwork = await generateArt(prompt, references);
    } catch (error) {
      await save({ picturePages: updatePage(page.id, { imageStatus: 'error', errorMessage: errorMessage(error) }) });
      if (shouldPauseAiBatch(error)) {
        await save({ pictureBookBuild: { phase: 'needs-attention', coverError, error: errorMessage(error) } });
        return current;
      }
      continue;
    }
    await save({ picturePages: updatePage(page.id, { imageBase64: artwork, imageStatus: 'done', errorMessage: undefined }) });
  }

  const ready = Boolean(current.outline?.coverImage && current.outline.backCoverImage) && Boolean(current.picturePages?.length) &&
    (current.picturePages ?? []).every((page) => Boolean(page.imageBase64));
  await save({ currentStep: 2, pictureBookBuild: ready ? { phase: 'ready' } : { phase: 'needs-attention', coverError } });
  return current;
}
