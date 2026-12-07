import { DEFAULT_STORY_SIZE, getPicturePageLayout, getPicturePageTextPlacement } from './pictureBookTypography';
import {
  CharacterBibleEntry,
  ChildrensAgeGroup,
  ChildrensArtStylePreset,
  ChildrensConfig,
  ChildrensFontFamily,
  ChildrensPageCount,
  ChildrensStoryStyle,
  ChildrensTrimSize,
  PicturePage,
  PicturePageLayout,
} from '../types';

export type ImageAspectRatio = '1:1' | '2:3' | '3:4' | '4:5' | '4:3' | '16:9' | '9:16';

export interface TrimSizeSpec {
  id: ChildrensTrimSize;
  label: string;
  shortLabel: string;
  orientation: 'Square' | 'Portrait' | 'Landscape';
  widthIn: number;
  heightIn: number;
  bleedWidthIn: number;
  bleedHeightIn: number;
  aspectRatio: ImageAspectRatio;
  description: string;
}

export const CHILDRENS_TRIM_SIZES: Record<ChildrensTrimSize, TrimSizeSpec> = {
  '8.5x8.5': {
    id: '8.5x8.5',
    label: '8.5" × 8.5" Square',
    shortLabel: '8.5×8.5',
    orientation: 'Square',
    widthIn: 8.5,
    heightIn: 8.5,
    bleedWidthIn: 8.625,
    bleedHeightIn: 8.75,
    aspectRatio: '1:1',
    description: 'Most popular KDP picture book square format.',
  },
  '8x10': {
    id: '8x10',
    label: '8" × 10" Portrait',
    shortLabel: '8×10',
    orientation: 'Portrait',
    widthIn: 8.0,
    heightIn: 10.0,
    bleedWidthIn: 8.125,
    bleedHeightIn: 10.25,
    aspectRatio: '4:5',
    description: 'Classic tall storybook portrait trim.',
  },
  '8.5x11': {
    id: '8.5x11',
    label: '8.5" × 11" Large Portrait',
    shortLabel: '8.5×11',
    orientation: 'Portrait',
    widthIn: 8.5,
    heightIn: 11.0,
    bleedWidthIn: 8.625,
    bleedHeightIn: 11.25,
    aspectRatio: '3:4',
    description: 'Oversized display trim for rich full-page art.',
  },
  '8.25x6': {
    id: '8.25x6',
    label: '8.25" × 6" Landscape',
    shortLabel: '8.25×6',
    orientation: 'Landscape',
    widthIn: 8.25,
    heightIn: 6.0,
    bleedWidthIn: 8.375,
    bleedHeightIn: 6.25,
    aspectRatio: '4:3',
    description: 'Wide scenic landscape ideal for panoramic worlds.',
  },
};

export const CHILDRENS_AGE_GROUPS: Array<{
  id: ChildrensAgeGroup;
  label: string;
  formatLabel: string;
  wordsPerPage: string;
  description: string;
}> = [
  {
    id: '0-3',
    label: 'Ages 0–3',
    formatLabel: 'Board Book',
    wordsPerPage: '5–15 words / page',
    description: 'Simple rhythmic phrases, high-contrast shapes, gentle repetition.',
  },
  {
    id: '3-5',
    label: 'Ages 3–5',
    formatLabel: 'Picture Book',
    wordsPerPage: '15–40 words / page',
    description: 'Playful read-aloud cadence, expressive characters, clear story arc.',
  },
  {
    id: '5-8',
    label: 'Ages 5–8',
    formatLabel: 'Early Reader',
    wordsPerPage: '35–75 words / page',
    description: 'Richer vocabulary, fuller scenes, engaging dialogue and wonder.',
  },
];

export const CHILDRENS_PAGE_COUNTS: ChildrensPageCount[] = [8, 12, 16, 20, 24, 28, 32, 36];

export const CHILDRENS_STORY_STYLES: Array<{
  id: ChildrensStoryStyle;
  label: string;
  description: string;
}> = [
  {
    id: 'rhyming',
    label: 'Rhyming Couplets',
    description: 'Musical AABB/ABCB rhythm with strict meter made for reading aloud.',
  },
  {
    id: 'bedtime',
    label: 'Gentle Bedtime',
    description: 'Soothing, dreamy lullaby cadence winding down toward sleep.',
  },
  {
    id: 'silly',
    label: 'Silly & Playful',
    description: 'Giggle-inducing humor, bouncy sound effects, and joyful surprises.',
  },
  {
    id: 'adventure',
    label: 'Read-Aloud Adventure',
    description: 'Courageous quests, discovery, and heartwarming triumph.',
  },
  {
    id: 'educational',
    label: 'Social-Emotional / Educational',
    description: 'Kindness, curiosity, feelings, nature, or gentle learning themes.',
  },
];

export const CHILDRENS_ART_STYLE_PRESETS: Array<{
  id: ChildrensArtStylePreset;
  label: string;
  shortDescription: string;
  defaultPrompt: string;
}> = [
  {
    id: 'watercolor',
    label: 'Soft Watercolor & Pencil',
    shortDescription: 'Warm hand-painted washes with delicate colored-pencil outlines.',
    defaultPrompt:
      'Whimsical hand-painted children’s book watercolor illustration on textured cold-press cotton paper, delicate warm colored-pencil linework, soft luminous sunlight, gentle layered washes, expressive friendly character faces, rich storybook warmth.',
  },
  {
    id: 'gouache',
    label: 'Cozy Gouache Storybook',
    shortDescription: 'Velvety matte brushwork, rich color harmony, modern classic feel.',
    defaultPrompt:
      'Rich matte gouache children’s picture book illustration, tactile dry-brush textures, cozy harmonious color palette, soft atmospheric lighting, charming hand-crafted modern classic editorial aesthetic.',
  },
  {
    id: 'pastel',
    label: 'Dreamy Chalk Pastel',
    shortDescription: 'Cloud-soft velvety edges and glowing bedtime atmosphere.',
    defaultPrompt:
      'Dreamy soft chalk pastel and colored-pencil storybook illustration, velvety feathered textures, warm glowing highlights, gentle bedtime atmosphere, tender and comforting children’s picture book aesthetic.',
  },
  {
    id: 'ink-wash',
    label: 'Classic Pen & Ink Wash',
    shortDescription: 'Expressive dip-pen linework tinted with airy botanical washes.',
    defaultPrompt:
      'Timeless classic children’s book pen-and-ink illustration with airy translucent watercolor washes, lively expressive linework, storybook woodland charm, subtle paper grain, balanced clean composition.',
  },
  {
    id: '3d-storybook',
    label: '3D Tactile Storybook',
    shortDescription: 'Soft clay/plush lighting like an animated feature film still.',
    defaultPrompt:
      'Charming tactile 3D storybook illustration with soft cinematic rim lighting, subtle felt and painted-wood material textures, adorable expressive proportions, vibrant Pixar-inspired warmth and depth of field.',
  },
  {
    id: 'paper-cutout',
    label: 'Layered Paper Cutout',
    shortDescription: 'Hand-cut collage textures with playful layered paper shadows.',
    defaultPrompt:
      'Vibrant layered hand-cut paper collage children’s book illustration, textured craft papers with subtle drop shadows, bold playful shapes, joyful folk-art charm and crisp depth.',
  },
  {
    id: 'custom',
    label: 'Custom Art Direction',
    shortDescription: 'Write your own locked global art style prompt.',
    defaultPrompt:
      'Vibrant full-color children’s picture book illustration, expressive charming characters, cohesive lighting and color palette, polished editorial storybook finish.',
  },
];

export const PICTURE_PAGE_LAYOUTS: Array<{
  id: PicturePageLayout;
  label: string;
  shortLabel: string;
  interiorPageSpan: number;
  description: string;
}> = [
  {
    id: 'full-bleed-text-bottom',
    label: 'Text on artwork · Bottom',
    shortLabel: 'Full · Bottom',
    interiorPageSpan: 1,
    description: 'Edge-to-edge art with story text nestled cleanly along the bottom.',
  },
  {
    id: 'full-bleed-text-top',
    label: 'Text on artwork · Top',
    shortLabel: 'Full · Top',
    interiorPageSpan: 1,
    description: 'Edge-to-edge art with story text placed in open sky/top negative space.',
  },
  {
    id: 'facing-text-left-art-right',
    label: 'Facing Spread · Text Left / Art Right',
    shortLabel: 'Facing Spread',
    interiorPageSpan: 2,
    description: 'Clean cream story page on the left paired with full-bleed art on the right (2 interior pages).',
  },
  {
    id: 'framed-vignette',
    label: 'Framed Vignette',
    shortLabel: 'Vignette',
    interiorPageSpan: 1,
    description: 'Softly framed spot illustration centered above classic storybook text.',
  },
];

export const CHILDRENS_FONT_OPTIONS: Array<{
  id: ChildrensFontFamily;
  label: string;
  className: string;
}> = [
  { id: 'storybook-serif', label: 'Storybook Serif', className: 'font-storybook-serif' },
  { id: 'rounded-sans', label: 'Rounded Sans', className: 'font-rounded-sans' },
  { id: 'playful-display', label: 'Playful Display', className: 'font-playful-display' },
];

export function getArtStyleDefaultPrompt(preset: ChildrensArtStylePreset): string {
  return (
    CHILDRENS_ART_STYLE_PRESETS.find((p) => p.id === preset)?.defaultPrompt ||
    CHILDRENS_ART_STYLE_PRESETS[0].defaultPrompt
  );
}

export function createDefaultChildrensConfig(
  overrides?: Partial<ChildrensConfig>
): ChildrensConfig {
  const artStylePreset: ChildrensArtStylePreset =
    overrides?.artStylePreset || 'watercolor';
  const rawTarget = Number(overrides?.targetPageCount);
  const safeTargetPageCount =
    Number.isFinite(rawTarget) && rawTarget >= 6
      ? Math.max(6, Math.min(48, Math.round(rawTarget)))
      : 16;

  return {
    ageGroup: overrides?.ageGroup || '3-5',
    trimSize: overrides?.trimSize || '8.5x8.5',
    includeBleed: overrides?.includeBleed ?? true,
    targetPageCount: safeTargetPageCount,
    storyStyle: overrides?.storyStyle || 'rhyming',
    artStylePreset,
    artStylePrompt:
      overrides?.artStylePrompt?.trim() || getArtStyleDefaultPrompt(artStylePreset),
    dedication: overrides?.dedication || '',
    typography: {
      fontFamily: overrides?.typography?.fontFamily || 'storybook-serif',
      fontSize: overrides?.typography?.fontSize ?? DEFAULT_STORY_SIZE,
      textColor: overrides?.typography?.textColor || '#1e293b',
      backdropStyle: overrides?.typography?.backdropStyle || 'blended',
    },
  };
}

export function getTrimSpec(trimSize?: ChildrensTrimSize): TrimSizeSpec {
  return CHILDRENS_TRIM_SIZES[trimSize || '8.5x8.5'] || CHILDRENS_TRIM_SIZES['8.5x8.5'];
}

export interface KdpPageCountSummary {
  frontMatterPages: number; // Title Page (1) + Copyright/Dedication (1) = 2
  storyInteriorPages: number;
  closingEndPages: number; // Closing End Page (1) + optional parity page (1)
  rawTotalPages: number;
  minRequiredPages: number; // 24 for KDP premium color
  needsPadding: boolean;
  padPagesNeeded: number;
  paddedTotalPages: number;
}

/**
 * Calculates exact single-page KDP interior page counts.
 * Facing text/art entries take 2 interior pages; full-bleed & vignette take 1.
 */
export function calculateKdpInteriorPages(
  pages: PicturePage[] = []
): KdpPageCountSummary {
  const frontMatterPages = 2; // Page 1: Title Page, Page 2: Copyright & Dedication
  const storyInteriorPages = pages.reduce((sum, p) => {
    return sum + (getPicturePageLayout(p) === 'facing-text-left-art-right' ? 2 : 1);
  }, 0);

  // Closing End Page (1) plus 1 back endpaper if needed for even page count
  const baseClosing = 1;
  const subtotal = frontMatterPages + storyInteriorPages + baseClosing;
  const parityExtra = subtotal % 2 === 1 ? 1 : 0;
  const closingEndPages = baseClosing + parityExtra;
  const rawTotalPages = subtotal + parityExtra;

  const minRequiredPages = 24;
  const needsPadding = rawTotalPages < minRequiredPages;
  const padPagesNeeded = needsPadding ? minRequiredPages - rawTotalPages : 0;
  const paddedTotalPages = Math.max(rawTotalPages, minRequiredPages);

  return {
    frontMatterPages,
    storyInteriorPages,
    closingEndPages,
    rawTotalPages,
    minRequiredPages,
    needsPadding,
    padPagesNeeded,
    paddedTotalPages,
  };
}

export function composeCharacterSheetPrompt(
  character: CharacterBibleEntry,
  artStylePrompt: string,
  fromUploadedPhoto = false
): string {
  if (fromUploadedPhoto) {
    return [
      `Transform the real person, dog, or pet shown in the attached photo into an adorable, expressive illustrated children's book cartoon character named "${character.name || 'Character'}" (${character.role || 'Main Character'}).`,
      `CRITICAL LIKENESS RULES: The cartoon character must unmistakably resemble the uploaded photo—preserving exact fur colors/markings, breed, ear shape, snout, tail, and collar/bandana (if a dog or pet), OR exact hair color/texture/style, skin tone, facial features, age, glasses, and clothing details (if a person).`,
      character.visualDescriptor
        ? `Locked visual details & styling: ${character.visualDescriptor}.`
        : '',
      `Illustrated Art Style (NOT a photograph—fully hand-illustrated storybook cartoon): ${artStylePrompt}`,
      'Composition: Clean full-body cartoon character standing in a warm, charming, joyful pose centered on a plain soft neutral cream background, with expressive storybook eyes and crisp readable silhouette.',
      'STRICT RULE: Include ZERO text, ZERO labels, ZERO letters, ZERO color-swatch annotations, and ZERO watermarks anywhere in the image.',
    ]
      .filter(Boolean)
      .join('\n');
  }

  return [
    `Children's picture book character reference sheet for "${character.name}" (${character.role || 'Character'}).`,
    `Locked visual appearance: ${character.visualDescriptor}.`,
    `Art Style: ${artStylePrompt}`,
    'Composition: Clean full-body character design centered on a plain soft neutral cream background, showing clear silhouette, exact outfit details, colors, proportions, and warm friendly facial expression.',
    'STRICT RULE: Include ZERO text, ZERO labels, ZERO letters, ZERO color-swatch annotations, and ZERO watermarks anywhere in the image.',
  ].join('\n');
}

export function composePageIllustrationPrompt(
  page: PicturePage,
  config: ChildrensConfig,
  characterBible: CharacterBibleEntry[],
  tweakInstruction?: string,
  referenceLabels?: string[],
  charRefIndexMap?: Map<string, number>
): string {
  const assignedCharacters = characterBible.filter((c) =>
    page.characterIds?.includes(c.id)
  );

  const refMapBlock =
    Array.isArray(referenceLabels) && referenceLabels.length > 0
      ? `ORDERED REFERENCE IMAGE MAP (FOLLOW STRICTLY BY INDEX):\n${referenceLabels.join('\n')}`
      : '';

  const formatCharBlock = (c: CharacterBibleEntry): string => {
    const refIdx = charRefIndexMap?.get(c.id);
    const outfits = Array.isArray(c.outfits) ? c.outfits : [];
    const overrideId = page.outfitOverrides?.[c.id];
    const activeOutfit =
      (overrideId && outfits.find((o) => o.id === overrideId)) ||
      (c.activeOutfitId && outfits.find((o) => o.id === c.activeOutfitId)) ||
      outfits[0];

    const titleLine = refIdx
      ? `- ${c.name} (${c.role || 'Character'}) [STRICT MATCH to Reference ${refIdx}]:`
      : `- ${c.name} (${c.role || 'Character'}):`;

    const dna = c.visualDNA;
    const hasDna = Boolean(
      dna &&
        (dna.buildAndScale?.trim() ||
          dna.faceAndFeatures?.trim() ||
          dna.exactMarkings?.trim() ||
          dna.colors?.trim() ||
          dna.signatureDetails?.trim() ||
          dna.neverChangeRules?.trim())
    );

    if (hasDna && dna) {
      const lines = [titleLine];
      if (dna.buildAndScale?.trim()) lines.push(`  • Build & Scale: ${dna.buildAndScale.trim()}`);
      if (dna.faceAndFeatures?.trim()) lines.push(`  • Face & Features: ${dna.faceAndFeatures.trim()}`);
      if (dna.exactMarkings?.trim()) lines.push(`  • Exact Markings (Left/Right): ${dna.exactMarkings.trim()}`);
      if (dna.colors?.trim()) lines.push(`  • Exact Colors: ${dna.colors.trim()}`);
      if (dna.signatureDetails?.trim()) lines.push(`  • Signature Details: ${dna.signatureDetails.trim()}`);
      if (activeOutfit && (activeOutfit.name?.trim() || activeOutfit.description?.trim())) {
        lines.push(
          `  • Active Outfit for This Page (${activeOutfit.name.trim() || 'Outfit'}): ${activeOutfit.description.trim() || activeOutfit.name.trim()}`
        );
      }
      if (dna.neverChangeRules?.trim()) {
        lines.push(`  • NEVER CHANGE RULES: ${dna.neverChangeRules.trim()}`);
      }
      return lines.join('\n');
    }

    const lines = [`${titleLine} ${c.visualDescriptor}`];
    if (activeOutfit && (activeOutfit.name?.trim() || activeOutfit.description?.trim())) {
      lines.push(
        `  • Active Outfit for This Page (${activeOutfit.name.trim() || 'Outfit'}): ${activeOutfit.description.trim() || activeOutfit.name.trim()}`
      );
    }
    return lines.join('\n');
  };

  const characterLines =
    assignedCharacters.length > 0
      ? `LOCKED CHARACTER VISUAL DNA & OUTFITS (stay 100% visually faithful to the mapped identity references and rules below. Use the specified active outfit for this page):\n${assignedCharacters
          .map(formatCharBlock)
          .join('\n')}`
      : 'Keep characters and world visually consistent with the storybook art style.';

  const relativeScaleBlock =
    assignedCharacters.length >= 2
      ? `RELATIVE SIZE & PROPORTIONS (2+ characters share this scene — preserve accurate relative heights and body scale between them):\n${assignedCharacters
          .map(
            (c) =>
              `- ${c.name}: ${
                c.visualDNA?.buildAndScale?.trim() ||
                c.visualDescriptor.slice(0, 140) ||
                c.role
              }`
          )
          .join('\n')}`
      : '';

  const trim = getTrimSpec(config.trimSize);
  const { placement, reserve } = getPicturePageTextPlacement(page, config.typography.fontSize, trim.widthIn / trim.heightIn);
  const negativeSpaceHint = placement === 'top' || placement === 'bottom'
    ? `Paint continuous scenery edge-to-edge, including all four corners. Carry the scene's colors and textures through the ${placement} ${reserve}% where Lore will overlay lettering. Keep detail low there. No white footer, blank caption panel, border, or fade to paper, even if the scene brief suggests one. Put faces, hands, important props and the main action outside the lettering area.`
    : placement === 'framed'
      ? 'Compose a self-contained illustration with the scene and faces away from the outer edges. Lore will place the story lettering in the paper area beneath the framed image.'
      : 'Compose an edge-to-edge illustration for the facing artwork page. Lore will typeset the story separately on the facing text page.';

  const parts = [
    `SINGLE CONTINUOUS FULL-COLOR CHILDREN'S PICTURE BOOK SCENE ILLUSTRATION (Ages ${config.ageGroup}).`,
    refMapBlock,
    `PRINT LAYOUT REQUIREMENT: ${negativeSpaceHint}`,
    `LOCKED GLOBAL ART STYLE: ${config.artStylePrompt}`,
    characterLines,
    "Match each returning character’s face, silhouette, coloring, markings and relative size across illustrations. Draw only characters called for in this scene; vary their pose, expression and camera angle to tell this moment.",
    relativeScaleBlock,
    `SCENE DESCRIPTION: ${page.illustrationPrompt}`,
    `STORY MOMENT CONTEXT (do NOT write these words in the art): "${page.storyText}"`,
    'PRINT SAFE AREA: Leave generous clearance around important faces and focal action for print trimming. Follow the print layout requirement even when the scene brief or art adjustments request tighter framing.',
  ].filter(Boolean);

  if (tweakInstruction && tweakInstruction.trim()) {
    parts.push(`USER ADJUSTMENT REQUEST: ${tweakInstruction.trim()}`);
  }

  parts.push(
    'STRICT ANTI-ARTIFACT & NO-TEXT RULES: Render ONE unified storybook scene only. NEVER draw a split-screen panel, multi-view grid, character turnaround sheet, standing front/side/back pose lineup, comic panels, white studio backdrop, or book borders. Include ZERO text, ZERO letters, ZERO words, ZERO speech bubbles, ZERO page numbers, ZERO logos, and ZERO watermarks anywhere inside the artwork.'
  );

  return parts.join('\n\n');
}

export function composeChildrensCoverPrompt(
  title: string,
  synopsis: string,
  authorName: string,
  config: ChildrensConfig,
  characterBible: CharacterBibleEntry[],
  referenceLabels?: string[],
  charRefIndexMap?: Map<string, number>
): string {
  const mainChars = characterBible.slice(0, 4);

  const refMapBlock =
    Array.isArray(referenceLabels) && referenceLabels.length > 0
      ? `ORDERED REFERENCE IMAGE MAP (FOLLOW STRICTLY BY INDEX):\n${referenceLabels.join('\n')}`
      : '';

  const charBlock =
    mainChars.length > 0
      ? `FEATURED CHARACTERS (stay 100% visually faithful to their mapped turnaround sheet reference(s), Visual DNA, never-change rules, and active outfits):\n${mainChars
          .map((c) => {
            const refIdx = charRefIndexMap?.get(c.id);
            const outfits = Array.isArray(c.outfits) ? c.outfits : [];
            const activeOutfit =
              (c.activeOutfitId && outfits.find((o) => o.id === c.activeOutfitId)) ||
              outfits[0];
            const prefix = refIdx
              ? `- ${c.name} (${c.role}) [STRICT MATCH to Reference ${refIdx}]:`
              : `- ${c.name} (${c.role}):`;
            const dna = c.visualDNA;
            const hasDna = Boolean(
              dna &&
                (dna.buildAndScale?.trim() ||
                  dna.faceAndFeatures?.trim() ||
                  dna.exactMarkings?.trim() ||
                  dna.colors?.trim() ||
                  dna.signatureDetails?.trim() ||
                  dna.neverChangeRules?.trim())
            );
            if (hasDna && dna) {
              const lines = [prefix];
              if (dna.buildAndScale?.trim()) lines.push(`  • Build & Scale: ${dna.buildAndScale.trim()}`);
              if (dna.faceAndFeatures?.trim()) lines.push(`  • Face & Features: ${dna.faceAndFeatures.trim()}`);
              if (dna.exactMarkings?.trim()) lines.push(`  • Exact Markings: ${dna.exactMarkings.trim()}`);
              if (dna.colors?.trim()) lines.push(`  • Colors: ${dna.colors.trim()}`);
              if (dna.signatureDetails?.trim()) lines.push(`  • Signature Details: ${dna.signatureDetails.trim()}`);
              if (activeOutfit && (activeOutfit.name?.trim() || activeOutfit.description?.trim())) {
                lines.push(
                  `  • Book Outfit (${activeOutfit.name.trim() || 'Outfit'}): ${activeOutfit.description.trim() || activeOutfit.name.trim()}`
                );
              }
              if (dna.neverChangeRules?.trim()) lines.push(`  • NEVER CHANGE: ${dna.neverChangeRules.trim()}`);
              return lines.join('\n');
            }
            return `${prefix} ${c.visualDescriptor}`;
          })
          .join('\n')}`
      : '';

  const relativeScaleBlock =
    mainChars.length >= 2
      ? `RELATIVE SIZE & PROPORTIONS (keep character heights and body scale accurately proportioned to each other):\n${mainChars
          .map(
            (c) =>
              `- ${c.name}: ${
                c.visualDNA?.buildAndScale?.trim() ||
                c.visualDescriptor.slice(0, 140) ||
                c.role
              }`
          )
          .join('\n')}`
      : '';

  const trimmedAuthor = authorName.trim();
  const authorDirective = trimmedAuthor
    ? `Author Credit: Display "By ${trimmedAuthor}" cleanly near the bottom center in legible storybook typography spelled with exact accuracy.`
    : 'Do NOT invent or include any placeholder author name.';

  return [
    `Create a flat 2D print-ready FRONT COVER for a children's picture book (Ages ${config.ageGroup}) titled "${title}".`,
    refMapBlock,
    `Synopsis: ${synopsis}`,
    `LOCKED ART STYLE: ${config.artStylePrompt}`,
    charBlock,
    relativeScaleBlock,
    `Typography: Display the book title "${title}" prominently and legibly in warm, playful storybook display lettering in the upper third of the cover, spelled with 100% accuracy.`,
    authorDirective,
    'IMPORTANT: Single cohesive storybook cover scene extending edge-to-edge for print bleed. NEVER render a split-screen grid, turnaround model-sheet poses, 3D book mockup, spine, pages, table, or background surface.',
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function detectBase64ImageMime(base64: string): string {
  const trimmed = (base64 || '').trim();
  if (trimmed.startsWith('data:')) {
    const match = trimmed.match(/^data:([^;]+);base64,/);
    if (match) return match[1];
  }
  if (trimmed.startsWith('iVBOR')) return 'image/png';
  if (trimmed.startsWith('UklGR')) return 'image/webp';
  if (trimmed.startsWith('R0lGO')) return 'image/gif';
  return 'image/jpeg';
}

export function toDataUri(base64: string): string {
  const trimmed = (base64 || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('data:')) return trimmed;
  return `data:${detectBase64ImageMime(trimmed)};base64,${trimmed}`;
}

/**
 * Gracefully compresses an uploaded or AI-generated Base64 image via canvas
 * (JPEG quality 0.92, max dimension 1800px) so print resolution stays crisp
 * while IndexedDB and Google Apps Script Drive sync remain fast and reliable.
 */
export function compressImageBase64(
  rawBase64OrDataUrl: string,
  maxDimension = 1800,
  quality = 0.92
): Promise<string> {
  if (typeof Image === 'undefined' || typeof document === 'undefined') {
    const stripped = rawBase64OrDataUrl.includes(',')
      ? rawBase64OrDataUrl.split(',')[1]
      : rawBase64OrDataUrl;
    return Promise.resolve(stripped);
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          resolve(
            rawBase64OrDataUrl.includes(',')
              ? rawBase64OrDataUrl.split(',')[1]
              : rawBase64OrDataUrl
          );
          return;
        }
        const scale = Math.min(1, maxDimension / Math.max(w, h));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(
            rawBase64OrDataUrl.includes(',')
              ? rawBase64OrDataUrl.split(',')[1]
              : rawBase64OrDataUrl
          );
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const compressed = canvas.toDataURL('image/jpeg', quality);
        resolve(compressed.split(',')[1] || '');
      } catch {
        resolve(
          rawBase64OrDataUrl.includes(',')
            ? rawBase64OrDataUrl.split(',')[1]
            : rawBase64OrDataUrl
        );
      }
    };
    img.onerror = () => {
      resolve(
        rawBase64OrDataUrl.includes(',')
          ? rawBase64OrDataUrl.split(',')[1]
          : rawBase64OrDataUrl
      );
    };
    img.src = toDataUri(rawBase64OrDataUrl);
  });
}

export function getTypographyFontClass(fontFamily?: ChildrensFontFamily): string {
  switch (fontFamily) {
    case 'rounded-sans':
      return 'font-rounded-sans';
    case 'playful-display':
      return 'font-playful-display';
    case 'storybook-serif':
    default:
      return 'font-storybook-serif';
  }
}

export interface ImageBandPalette {
  r: number;
  g: number;
  b: number;
  isDark: boolean;
}

/**
 * Samples the actual color and brightness of the top or bottom 30% of an illustration
 * so text and its soft feathered edge gradient blend seamlessly into the artwork itself
 * without ever placing a mismatched colored box over the image.
 */
export async function sampleImageBandPalette(
  rawBase64OrDataUrl: string,
  band: 'top' | 'bottom'
): Promise<ImageBandPalette> {
  const fallback: ImageBandPalette = { r: 18, g: 24, b: 38, isDark: true };
  if (typeof window === 'undefined' || typeof document === 'undefined' || !rawBase64OrDataUrl) {
    return fallback;
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const size = 32;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(fallback);
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const startRow = band === 'top' ? 0 : Math.floor(size * 0.7);
        const endRow = band === 'top' ? Math.ceil(size * 0.3) : size;
        const data = ctx.getImageData(0, startRow, size, endRow - startRow).data;

        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let count = 0;
        for (let i = 0; i < data.length; i += 4) {
          rSum += data[i];
          gSum += data[i + 1];
          bSum += data[i + 2];
          count += 1;
        }
        if (count === 0) {
          resolve(fallback);
          return;
        }
        const avgR = rSum / count;
        const avgG = gSum / count;
        const avgB = bSum / count;
        const lum = (0.299 * avgR + 0.587 * avgG + 0.114 * avgB) / 255;
        const isDark = lum < 0.62;

        if (isDark) {
          resolve({
            r: Math.round(avgR * 0.52),
            g: Math.round(avgG * 0.52),
            b: Math.round(avgB * 0.52),
            isDark: true,
          });
        } else {
          resolve({
            r: Math.round(avgR + (255 - avgR) * 0.48),
            g: Math.round(avgG + (255 - avgG) * 0.48),
            b: Math.round(avgB + (255 - avgB) * 0.48),
            isDark: false,
          });
        }
      } catch {
        resolve(fallback);
      }
    };
    img.onerror = () => resolve(fallback);
    img.src = toDataUri(rawBase64OrDataUrl);
  });
}
