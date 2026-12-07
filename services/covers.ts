import type { BookOutline, BookProject } from '../types';
import { generateImageWithMeta } from './ai';
import { collectOrderedReferencesForCover } from './characterVault';
import {
  composeChildrensCoverPrompt, compressImageBase64, createDefaultChildrensConfig, getTrimSpec,
} from './kidsPresets';

export type BookCoverSide = 'front' | 'back';
type CoverPair = Required<Pick<BookOutline, 'coverImage' | 'backCoverImage'>>;

export function getBookCover(project: Pick<BookProject, 'outline'>, side: BookCoverSide) {
  return side === 'front' ? project.outline?.coverImage : project.outline?.backCoverImage;
}

export async function generateBookCovers(project: BookProject, {
  backOnly = false,
  generate = generateImageWithMeta,
  prepare = (image: string) => compressImageBase64(image, 3600, 0.94),
  onFrontReady,
  signal,
}: {
  backOnly?: boolean;
  generate?: typeof generateImageWithMeta;
  prepare?: (image: string) => Promise<string>;
  onFrontReady?: (image: string) => void | Promise<void>;
  signal?: AbortSignal;
} = {}): Promise<CoverPair> {
  const { outline } = project;
  if (!outline) throw new Error('Add a book outline before generating covers.');

  const isPictureBook = project.bookType === 'childrens';
  const config = createDefaultChildrensConfig(project.childrensConfig);
  const aspectRatio = isPictureBook ? getTrimSpec(config.trimSize).aspectRatio : '2:3';
  const characters = isPictureBook ? project.characterBible ?? [] : [];
  const { referenceImages, referenceLabels, charRefIndexMap } = collectOrderedReferencesForCover(characters);
  const author = project.authorName?.trim();
  const printLayout = 'Fill the entire panel with artwork for bleed. Keep all lettering and important artwork at least 10% in from every edge. Output one flat rectangular panel only, with no spine, mockup, border or crop marks.';
  const frontPrompt = isPictureBook
    ? composeChildrensCoverPrompt(outline.title, outline.description, author ?? '', config,
      characters, referenceLabels, charRefIndexMap)
    : [
      `Create a FRONT COVER for "${outline.title}". Display the title exactly as written, with striking, legible typography.`,
      author ? `Display the author name "${author}" exactly as written.` : 'Leave the author name off.',
      `Book synopsis: ${outline.description}`,
    ].join('\n');

  const createCover = async (side: BookCoverSide, prompt: string, refs: string[], labels: string[]) => {
    signal?.throwIfAborted();
    try {
      const { image } = await generate(prompt, aspectRatio, {
        mode: side === 'front' ? 'cover' : 'back-cover', referenceImages: refs, referenceLabels: labels, signal,
      });
      if (!image?.trim()) throw new Error('The image model returned no artwork.');
      const prepared = await prepare(image);
      if (!prepared.trim()) throw new Error('The cover artwork could not be saved.');
      return prepared;
    } catch (error) {
      signal?.throwIfAborted();
      const detail = error instanceof Error ? error.message : 'Try again.';
      throw Object.assign(new Error(`Could not generate the ${side} cover. ${detail}`, { cause: error }), {
        status: (error as { status?: number } | null)?.status,
        code: (error as { code?: string } | null)?.code,
      });
    }
  };

  const coverImage = (backOnly && outline.coverImage)
    || await createCover('front', `${printLayout}\n\n${frontPrompt}`, referenceImages, referenceLabels);
  signal?.throwIfAborted();
  if (!outline.coverImage && !outline.backCoverImage) await onFrontReady?.(coverImage);
  const backLabels = ['Reference 1 = finished front cover, for visual continuity',
    ...referenceLabels.map((label, index) => label.replace(/^Reference \d+/, `Reference ${index + 2}`))];
  const backPrompt = [
    `Create the BACK COVER for "${outline.title}". Match the reference front cover’s palette, art style, setting and visual motifs. Make a distinct companion composition that reads as the back of the same book.`,
    printLayout,
    'Keep the lower right clear of lettering and important artwork for a barcode added at print time. Leave out any barcode, ISBN, price, publisher logo, endorsements, front-cover title and author byline.',
    outline.description?.trim()
      ? `Set a short, readable, spoiler-free teaser based on this synopsis. Keep the lettering clear and the background quiet where the teaser sits. Synopsis: ${outline.description}`
      : 'Create an artwork-only back with open space for future copy.',
  ].join('\n\n');
  const backCoverImage = await createCover('back', backPrompt, [coverImage, ...referenceImages], backLabels);
  signal?.throwIfAborted();
  return { coverImage, backCoverImage };
}

function applyBookCovers(current: BookProject, requested: BookProject, covers: Partial<CoverPair>): BookProject {
  const outline = current.outline;
  if (!outline || outline.title !== requested.outline?.title || outline.description !== requested.outline.description
    || outline.coverImage !== requested.outline.coverImage || outline.backCoverImage !== requested.outline.backCoverImage
    || current.authorName !== requested.authorName
    || current.characterBible !== requested.characterBible
    || current.childrensConfig?.ageGroup !== requested.childrensConfig?.ageGroup
    || current.childrensConfig?.trimSize !== requested.childrensConfig?.trimSize
    || current.childrensConfig?.artStylePrompt !== requested.childrensConfig?.artStylePrompt) return current;
  return { ...current, outline: { ...outline, ...covers } };
}

export async function updateBookCoverArtwork(
  project: BookProject,
  authorName: string,
  patch: (update: (latest: BookProject) => BookProject) => void,
  regenerateBoth: boolean,
): Promise<void> {
  const outline = project.outline;
  if (!outline) return;
  let expectedProject = project;
  const covers = await generateBookCovers({ ...project, authorName }, {
    backOnly: !regenerateBoth && Boolean(outline.coverImage && !outline.backCoverImage),
    onFrontReady: (coverImage) => {
      patch(latest => applyBookCovers(latest, project, { coverImage }));
      expectedProject = { ...project, outline: { ...outline, coverImage } };
    },
  });
  patch(latest => applyBookCovers(latest, expectedProject, covers));
}
