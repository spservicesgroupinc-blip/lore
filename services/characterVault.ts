import {
  BookProject,
  CharacterBibleEntry,
  CharacterOutfit,
  CharacterVisualDNA,
  ChildrensArtStylePreset,
  ChildrensConfig,
  PicturePage,
  Source,
  SourceType,
  VaultCharacter,
} from '../types';
import { getArtStyleDefaultPrompt, toDataUri } from './kidsPresets';

const makeId = () => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
};

export function createEmptyVisualDNA(
  overrides?: Partial<CharacterVisualDNA>
): CharacterVisualDNA {
  return {
    buildAndScale: overrides?.buildAndScale || '',
    faceAndFeatures: overrides?.faceAndFeatures || '',
    exactMarkings: overrides?.exactMarkings || '',
    colors: overrides?.colors || '',
    signatureDetails: overrides?.signatureDetails || '',
    neverChangeRules: overrides?.neverChangeRules || '',
  };
}

export function createDefaultOutfits(): CharacterOutfit[] {
  return [
    {
      id: makeId(),
      name: 'Everyday',
      description: '',
    },
  ];
}

export function createNewVaultCharacter(
  overrides?: Partial<VaultCharacter>
): VaultCharacter {
  const lockedArtStyle: ChildrensArtStylePreset =
    overrides?.lockedArtStyle || 'watercolor';
  return {
    id: overrides?.id || makeId(),
    name: overrides?.name || '',
    role: overrides?.role || 'Main Character',
    seriesTag: overrides?.seriesTag || '',
    lockedArtStyle,
    lockedArtStylePrompt:
      overrides?.lockedArtStylePrompt || getArtStyleDefaultPrompt(lockedArtStyle),
    status: overrides?.status || 'draft',
    visualDNA: createEmptyVisualDNA(overrides?.visualDNA),
    outfits:
      Array.isArray(overrides?.outfits) && overrides.outfits.length > 0
        ? overrides.outfits.map((o) => ({ ...o }))
        : createDefaultOutfits(),
    turnaroundSheetUrl: overrides?.turnaroundSheetUrl,
    previousTurnaroundSheetUrl: overrides?.previousTurnaroundSheetUrl,
    sourcePhotoData: overrides?.sourcePhotoData,
    sourcePhotos: Array.isArray(overrides?.sourcePhotos)
      ? [...overrides.sourcePhotos]
      : overrides?.sourcePhotoData
        ? [overrides.sourcePhotoData]
        : [],
    lastModified: overrides?.lastModified || Date.now(),
  };
}

export function getCharacterSheetImage(
  char?: Pick<CharacterBibleEntry, 'turnaroundSheetUrl' | 'referenceImageBase64'> | null
): string | undefined {
  if (!char) return undefined;
  return char.turnaroundSheetUrl || char.referenceImageBase64 || undefined;
}

export function hasStructuredDNA(dna?: CharacterVisualDNA): boolean {
  if (!dna) return false;
  return Boolean(
    dna.buildAndScale?.trim() ||
      dna.faceAndFeatures?.trim() ||
      dna.exactMarkings?.trim() ||
      dna.colors?.trim() ||
      dna.signatureDetails?.trim() ||
      dna.neverChangeRules?.trim()
  );
}

export function buildVisualDescriptorFromDNA(
  dna?: CharacterVisualDNA,
  activeOutfit?: CharacterOutfit | null
): string {
  if (!dna) return activeOutfit?.description?.trim() || '';
  const parts: string[] = [];
  if (dna.buildAndScale?.trim()) parts.push(`Build & scale: ${dna.buildAndScale.trim()}.`);
  if (dna.faceAndFeatures?.trim()) parts.push(`Face & features: ${dna.faceAndFeatures.trim()}.`);
  if (dna.exactMarkings?.trim()) parts.push(`Exact markings: ${dna.exactMarkings.trim()}.`);
  if (dna.colors?.trim()) parts.push(`Colors: ${dna.colors.trim()}.`);
  if (dna.signatureDetails?.trim()) parts.push(`Signature details: ${dna.signatureDetails.trim()}.`);
  if (activeOutfit && (activeOutfit.name?.trim() || activeOutfit.description?.trim())) {
    parts.push(
      `Outfit (${activeOutfit.name.trim() || 'Active'}): ${activeOutfit.description.trim() || activeOutfit.name.trim()}.`
    );
  }
  if (dna.neverChangeRules?.trim()) {
    parts.push(`NEVER CHANGE: ${dna.neverChangeRules.trim()}.`);
  }
  return parts.join(' ');
}

export function resolveActiveOutfit(
  char: CharacterBibleEntry,
  page?: Pick<PicturePage, 'outfitOverrides'>
): CharacterOutfit | undefined {
  const outfits = Array.isArray(char.outfits) ? char.outfits : [];
  if (outfits.length === 0) return undefined;

  const pageOverrideId = page?.outfitOverrides?.[char.id];
  if (pageOverrideId) {
    const matchedOverride = outfits.find((o) => o.id === pageOverrideId);
    if (matchedOverride) return matchedOverride;
  }

  if (char.activeOutfitId) {
    const matchedBook = outfits.find((o) => o.id === char.activeOutfitId);
    if (matchedBook) return matchedBook;
  }

  return outfits[0];
}

/**
 * Creates a fully independent snapshot of a VaultCharacter inside a book's Character Bible.
 * Updating or deleting the VaultCharacter later will NEVER break existing books.
 */
export function snapshotVaultCharacterToBook(
  vaultChar: VaultCharacter,
  selectedOutfitId?: string
): CharacterBibleEntry {
  const copiedOutfits = (vaultChar.outfits || []).map((o) => ({ ...o }));
  const activeOutfit =
    (selectedOutfitId && copiedOutfits.find((o) => o.id === selectedOutfitId)) ||
    copiedOutfits[0];
  const copiedDNA = createEmptyVisualDNA(vaultChar.visualDNA);
  const sheet = vaultChar.turnaroundSheetUrl || undefined;

  return {
    id: makeId(),
    vaultCharacterId: vaultChar.id,
    name: vaultChar.name,
    role: vaultChar.role || 'Main Character',
    seriesTag: vaultChar.seriesTag || undefined,
    lockedArtStyle: vaultChar.lockedArtStyle,
    visualDNA: copiedDNA,
    outfits: copiedOutfits,
    activeOutfitId: activeOutfit?.id,
    turnaroundSheetUrl: sheet,
    referenceImageBase64: sheet,
    sourcePhotoBase64: vaultChar.sourcePhotoData || vaultChar.sourcePhotos?.[0],
    visualDescriptor: buildVisualDescriptorFromDNA(copiedDNA, activeOutfit),
  };
}

/**
 * Promotes a book-only CharacterBibleEntry into a reusable VaultCharacter in 1 click.
 */
export function promoteBookCharacterToVault(
  bookChar: CharacterBibleEntry,
  artStylePreset: ChildrensArtStylePreset,
  artStylePrompt?: string
): VaultCharacter {
  const existingDNA = hasStructuredDNA(bookChar.visualDNA)
    ? createEmptyVisualDNA(bookChar.visualDNA)
    : createEmptyVisualDNA({
        faceAndFeatures: bookChar.visualDescriptor || '',
        neverChangeRules:
          'Preserve exact face, proportions, markings, and signature colors consistently across every scene.',
      });

  const existingOutfits =
    Array.isArray(bookChar.outfits) && bookChar.outfits.length > 0
      ? bookChar.outfits.map((o) => ({ ...o }))
      : [
          {
            id: makeId(),
            name: 'Everyday',
            description: 'Standard storybook outfit matching the character sheet.',
          },
        ];

  const sheet = getCharacterSheetImage(bookChar);

  return {
    id: makeId(),
    name: bookChar.name.trim() || 'Untitled Character',
    role: bookChar.role.trim() || 'Main Character',
    seriesTag: bookChar.seriesTag || '',
    lockedArtStyle: bookChar.lockedArtStyle || artStylePreset || 'watercolor',
    lockedArtStylePrompt:
      artStylePrompt?.trim() ||
      getArtStyleDefaultPrompt(bookChar.lockedArtStyle || artStylePreset || 'watercolor'),
    status: sheet ? 'locked' : 'draft',
    visualDNA: existingDNA,
    outfits: existingOutfits,
    turnaroundSheetUrl: sheet,
    sourcePhotoData: bookChar.sourcePhotoBase64,
    sourcePhotos: bookChar.sourcePhotoBase64 ? [bookChar.sourcePhotoBase64] : [],
    lastModified: Date.now(),
  };
}

export function formatCharacterContinuityBlock(
  char: CharacterBibleEntry,
  refIndex?: number,
  page?: Pick<PicturePage, 'outfitOverrides'>
): string {
  const activeOutfit = resolveActiveOutfit(char, page);
  const header = refIndex
    ? `- ${char.name} (${char.role || 'Character'}) [STRICT MATCH to Reference ${refIndex}]:`
    : `- ${char.name} (${char.role || 'Character'}):`;

  if (hasStructuredDNA(char.visualDNA)) {
    const dna = char.visualDNA!;
    const lines = [header];
    if (dna.buildAndScale?.trim()) lines.push(`  • Build & Scale: ${dna.buildAndScale.trim()}`);
    if (dna.faceAndFeatures?.trim()) lines.push(`  • Face & Features: ${dna.faceAndFeatures.trim()}`);
    if (dna.exactMarkings?.trim()) lines.push(`  • Exact Markings (Left/Right): ${dna.exactMarkings.trim()}`);
    if (dna.colors?.trim()) lines.push(`  • Exact Colors: ${dna.colors.trim()}`);
    if (dna.signatureDetails?.trim()) lines.push(`  • Signature Details: ${dna.signatureDetails.trim()}`);
    if (activeOutfit && (activeOutfit.name?.trim() || activeOutfit.description?.trim())) {
      lines.push(
        `  • Active Outfit (${activeOutfit.name.trim() || 'Outfit'}): ${activeOutfit.description.trim() || activeOutfit.name.trim()}`
      );
    }
    if (dna.neverChangeRules?.trim()) {
      lines.push(`  • NEVER CHANGE RULES: ${dna.neverChangeRules.trim()}`);
    }
    return lines.join('\n');
  }

  const fallbackLines = [`${header} ${char.visualDescriptor}`];
  if (activeOutfit && activeOutfit.description?.trim()) {
    fallbackLines.push(
      `  • Active Outfit (${activeOutfit.name.trim() || 'Outfit'}): ${activeOutfit.description.trim()}`
    );
  }
  return fallbackLines.join('\n');
}

export function buildRelativeScaleBlock(chars: CharacterBibleEntry[]): string {
  if (chars.length < 2) return '';
  const scaleLines = chars.map((c) => {
    const scaleText =
      c.visualDNA?.buildAndScale?.trim() ||
      c.visualDescriptor?.slice(0, 140) ||
      c.role ||
      'Standard storybook proportions';
    return `- ${c.name}: ${scaleText}`;
  });
  return `RELATIVE SIZE & PROPORTIONS (2+ characters share this scene — keep their exact height and body-scale ratios consistent with each other and their turnaround sheets):\n${scaleLines.join('\n')}`;
}

export interface OrderedReferenceBundle {
  referenceImages: string[];
  referenceLabels: string[];
  orderedCharacters: CharacterBibleEntry[];
  charRefIndexMap: Map<string, number>;
}

/** Use the same identity references for automatic builds, manual generation and edits. */
export function collectOrderedReferencesForPage(
  page: PicturePage,
  characterBible: CharacterBibleEntry[],
  sources: Source[] = [],
  book: Partial<Pick<BookProject, 'picturePages' | 'outline'>> = {},
  editCurrentPage = false,
): OrderedReferenceBundle {
  const referenceImages: string[] = [];
  const referenceLabels: string[] = [];
  const charRefIndexMap = new Map<string, number>();
  const orderedCharacters = characterBible.filter((char) => page.characterIds?.includes(char.id));

  function add(image: string | undefined, label: string) {
    if (!image) return undefined;
    const uri = toDataUri(image);
    const existing = referenceImages.indexOf(uri);
    if (existing >= 0) return existing + 1;
    if (referenceImages.length >= 6) return undefined;
    const index = referenceImages.push(uri);
    referenceLabels.push(`Reference ${index} = ${label}`);
    return index;
  }

  if (editCurrentPage) add(page.imageBase64, 'Current page illustration to edit in place');
  for (const char of orderedCharacters) {
    const sheet = getCharacterSheetImage(char);
    const index = add(sheet || char.sourcePhotoBase64,
      `${char.name} ${sheet ? 'turnaround sheet' : 'source photo for illustrated likeness'}`);
    if (index) charRefIndexMap.set(char.id, index);
  }

  // First appearances give returning characters a stable anchor across scene changes.
  // Later finished pages can supply that anchor when illustrating out of order.
  const finished = (book.picturePages ?? []).filter((other) => other.id !== page.id && other.imageBase64);
  const earlier = finished.filter((other) => other.pageNumber < page.pageNumber);
  const shared = (other: PicturePage) => orderedCharacters.filter((char) => other.characterIds?.includes(char.id));
  function addScene(other: PicturePage | undefined) {
    if (!other) return;
    const names = shared(other).map((char) => char.name).join(', ');
    return add(other.imageBase64, `Story page ${other.pageNumber}: match ${names || 'recurring characters visible in this scene'} in appearance only; draw the new action and setting.`);
  }
  for (const char of orderedCharacters) {
    if (charRefIndexMap.has(char.id)) continue;
    const firstAppearance = finished.find((other) => other.characterIds?.includes(char.id));
    const index = addScene(firstAppearance);
    if (index) charRefIndexMap.set(char.id, index);
  }

  const relevant = (other: PicturePage) => !orderedCharacters.length || shared(other).length > 0;
  const first = finished.find(relevant);
  if (!orderedCharacters.length) addScene(first);
  const previous = earlier.filter(relevant).at(-1);
  addScene(previous);
  if (!first && !previous) {
    if (!editCurrentPage) add(page.imageBase64, 'Current illustration for character appearance only');
    add(book.outline?.coverImage, 'Front cover: match returning characters only. Ignore cover composition and lettering.');
  }

  const style = sources.find((source) => source.type === SourceType.IMAGE && source.content);
  if (style) add(style.content.startsWith('data:') ? style.content : `data:${style.mimeType || 'image/jpeg'};base64,${style.content}`,
    'Global art style and color mood only');

  return { referenceImages, referenceLabels, orderedCharacters, charRefIndexMap };
}

/**
 * Collects ordered turnaround reference sheets for up to 4 featured characters on the book cover.
 */
export function collectOrderedReferencesForCover(
  characterBible: CharacterBibleEntry[]
): OrderedReferenceBundle {
  const referenceImages: string[] = [];
  const referenceLabels: string[] = [];
  const orderedCharacters: CharacterBibleEntry[] = [];
  const charRefIndexMap = new Map<string, number>();

  for (const char of characterBible) {
    const sheet = getCharacterSheetImage(char);
    if (sheet && referenceImages.length < 4) {
      referenceImages.push(toDataUri(sheet));
      const idx = referenceImages.length;
      charRefIndexMap.set(char.id, idx);
      orderedCharacters.push(char);
      referenceLabels.push(
        `Reference ${idx} = ${char.name || 'Character'} turnaround sheet`
      );
    }
  }

  return {
    referenceImages,
    referenceLabels,
    orderedCharacters,
    charRefIndexMap,
  };
}

/**
 * Builds a clean 3-view (Front, 3/4, Back) full-body turnaround sheet prompt for a VaultCharacter.
 */
export function composeTurnaroundSheetPrompt(
  character: VaultCharacter,
  artStylePrompt: string,
  photoCount = 0
): string {
  const everydayOutfit = character.outfits?.[0];
  const dna = character.visualDNA;

  const lines: string[] = [
    `Create a SINGLE clean 3-VIEW FULL-BODY CHARACTER TURNAROUND MODEL SHEET for children's picture book character "${character.name || 'Storybook Character'}" (${character.role || 'Main Character'}).`,
    'EXACT LAYOUT: Three standing full-body views of the SAME character arranged horizontally side-by-side on ONE pure plain solid white (#FFFFFF) background:',
    '  1. LEFT: Straight-on FRONT view',
    '  2. CENTER: Friendly THREE-QUARTER (3/4) view',
    '  3. RIGHT: Straight-on BACK view',
    'PROPORTION LOCK: All three views MUST share identical height, head-to-body ratio, ground baseline, colors, outfit, and exact left/right markings mirrored accurately on the back view.',
  ];

  if (photoCount > 0) {
    lines.push(
      `PHOTO REFERENCE MAPPING: ${
        photoCount === 1
          ? 'Reference 1 is a real photo of the subject.'
          : `References 1–${photoCount} are real photos of the same subject from different angles.`
      } Translate them into an unmistakable, charming hand-illustrated children's book cartoon character—preserving exact fur/hair colors, left/right markings, ears, facial features, and proportions (NOT a photograph).`
    );
  }

  lines.push(`LOCKED ART STYLE: ${artStylePrompt}`);

  const dnaLines: string[] = [];
  if (dna.buildAndScale?.trim()) dnaLines.push(`- Build & Scale: ${dna.buildAndScale.trim()}`);
  if (dna.faceAndFeatures?.trim()) dnaLines.push(`- Face & Features: ${dna.faceAndFeatures.trim()}`);
  if (dna.exactMarkings?.trim()) dnaLines.push(`- Exact Markings (Left/Right): ${dna.exactMarkings.trim()}`);
  if (dna.colors?.trim()) dnaLines.push(`- Colors: ${dna.colors.trim()}`);
  if (dna.signatureDetails?.trim()) dnaLines.push(`- Signature Details: ${dna.signatureDetails.trim()}`);
  if (everydayOutfit && (everydayOutfit.name?.trim() || everydayOutfit.description?.trim())) {
    dnaLines.push(
      `- Outfit (${everydayOutfit.name.trim() || 'Everyday'}): ${everydayOutfit.description.trim() || everydayOutfit.name.trim()}`
    );
  }
  if (dna.neverChangeRules?.trim()) dnaLines.push(`- NEVER CHANGE RULES: ${dna.neverChangeRules.trim()}`);

  if (dnaLines.length > 0) {
    lines.push(`CHARACTER VISUAL DNA:\n${dnaLines.join('\n')}`);
  }

  lines.push(
    'STRICT CLEANLINESS RULES: Pure solid plain white background only (no scenery, no props floating around, no ground shadows clutter, no grid lines, no boxes). ZERO text, ZERO labels, ZERO view titles ("Front/Back"), ZERO letters, ZERO color swatches, ZERO arrows, and ZERO watermarks anywhere in the image.'
  );

  return lines.join('\n\n');
}

/**
 * Builds an image-to-image tweak prompt against an existing 3-view turnaround sheet.
 */
export function composeTweakTurnaroundPrompt(
  character: VaultCharacter,
  artStylePrompt: string,
  tweakInstruction: string
): string {
  const dna = character.visualDNA;
  const everydayOutfit = character.outfits?.[0];

  const lines = [
    `Reference 1 = Existing 3-view turnaround model sheet for "${character.name || 'Character'}".`,
    `TARGETED SHEET TWEAK REQUEST: ${tweakInstruction.trim()}`,
    'EDIT RULES:',
    '- Keep the EXACT same 3-view horizontal layout (Front on left, 3/4 in center, Back on right) on a pure plain solid white (#FFFFFF) background.',
    '- Keep the EXACT same character identity, proportions, pose alignment, and locked art style from Reference 1—apply ONLY the requested tweak consistently across all three views (Front, 3/4, and Back).',
    `LOCKED ART STYLE: ${artStylePrompt}`,
  ];

  const dnaDetails = [
    dna.exactMarkings?.trim() ? `Exact Markings: ${dna.exactMarkings.trim()}` : '',
    dna.colors?.trim() ? `Colors: ${dna.colors.trim()}` : '',
    everydayOutfit?.description?.trim()
      ? `Outfit (${everydayOutfit.name}): ${everydayOutfit.description.trim()}`
      : '',
    dna.neverChangeRules?.trim() ? `NEVER CHANGE: ${dna.neverChangeRules.trim()}` : '',
  ].filter(Boolean);

  if (dnaDetails.length > 0) {
    lines.push(`VISUAL DNA TO PRESERVE:\n${dnaDetails.join('\n')}`);
  }

  lines.push(
    'STRICT RULE: Pure plain white background. ZERO text, ZERO labels, ZERO view titles, ZERO color swatches, ZERO grid lines, and ZERO watermarks.'
  );

  return lines.join('\n\n');
}

/**
 * Builds a targeted 1-click "Fix Character" image-to-image prompt using:
 *   Reference 1 = Current page illustration to edit
 *   References 2..N = Character identity and style references in labeled order
 */
export function composeFixCharacterPrompt(
  page: PicturePage,
  config: ChildrensConfig,
  references: OrderedReferenceBundle,
  fixInstruction: string
): string {
  const { referenceLabels, orderedCharacters, charRefIndexMap } = references;
  const charBlocks = orderedCharacters.map((char) => formatCharacterContinuityBlock(char, charRefIndexMap.get(char.id), page));
  const relativeScale = buildRelativeScaleBlock(orderedCharacters);

  const parts = [
    'TARGETED CHARACTER CONSISTENCY FIX (IMAGE-TO-IMAGE EDIT ON EXISTING STORYBOOK PAGE).',
    `ORDERED REFERENCE IMAGE MAP:\n${referenceLabels.join('\n')}`,
    `SPECIFIC FIX REQUESTED BY AUTHOR: ${fixInstruction.trim()}`,
    `LOCKED GLOBAL ART STYLE: ${config.artStylePrompt}`,
    charBlocks.length > 0
      ? `AUTHORITATIVE CHARACTER VISUAL DNA & ACTIVE OUTFITS:\n${charBlocks.join('\n')}`
      : '',
    relativeScale,
    `ORIGINAL SCENE CONTEXT: ${page.illustrationPrompt}`,
    'STRICT EDIT & ANTI-ARTIFACT RULES:',
    '- Edit Reference 1 in place: keep the exact setting, perspective, lighting, background colors, and open negative space intact while fixing the character(s) to match the supplied identity references, active outfits and the author fix request.',
    '- NEVER render a split-screen panel, character sheet grid, multiple views of the same character, turnaround poses, borders, or white studio background.',
    '- ZERO text, ZERO letters, ZERO words, ZERO speech bubbles, ZERO labels, and ZERO watermarks anywhere inside the artwork.',
  ].filter(Boolean);

  return parts.join('\n\n');
}
