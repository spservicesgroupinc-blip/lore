import {
  AlignmentType,
  BorderStyle,
  convertInchesToTwip,
  Document,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  Packer,
  Paragraph,
  TextRun,
} from 'docx';
import { BookOutline, ChapterContent, CloudExportRecord, User } from '../types';
import {
  stripChapterPrefix,
  stripLeadingDuplicateHeading,
} from './pdfExporter';
import { blobToBase64, CloudService } from './cloud';

type InlineStyle = 'normal' | 'bold' | 'italic' | 'bolditalic' | 'code';

interface StyledRun {
  text: string;
  style: InlineStyle;
}

type MarkdownBlock =
  | { type: 'heading'; level: number; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'blockquote'; text: string }
  | { type: 'ul_item'; text: string }
  | { type: 'ol_item'; text: string }
  | { type: 'hr' };

interface NormalizedDocxImage {
  bytes: Uint8Array;
  width: number;
  height: number;
}

const ORDERED_LIST_REF = 'lore-ordered-list';

/**
 * Applies clean typographic punctuation while preserving full UTF-8 Unicode
 * (unlike PDF WinAnsi standard fonts, DOCX natively supports all Unicode).
 */
function typographizeUnicode(raw: string): string {
  let s = (raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/\u00A0/g, ' ')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s*--\s*/g, '\u2014')
    .replace(/\.\.\./g, '\u2026');

  // Straight double quotes -> curly double quotes
  s = s.replace(/(^|[\s(\[{\u2014\u2013])"(?=\S)/g, '$1\u201C');
  s = s.replace(/"/g, '\u201D');

  // Straight single quotes / apostrophes -> curly single quotes
  s = s.replace(/(^|[\s(\[{\u2014\u2013\u201C])'(?=\S)/g, '$1\u2018');
  s = s.replace(/'/g, '\u2019');

  return s;
}

function normalizeForComparison(text: string): string {
  return text
    .toLowerCase()
    .replace(/[*_`~#]/g, '')
    .replace(/[\u2018\u2019']/g, '')
    .replace(/[\u201C\u201D"]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function isDuplicateOpeningHeading(
  headingText: string,
  rawChapTitle: string,
  cleanChapTitle: string,
  chapterNumber: number
): boolean {
  const normHeading = normalizeForComparison(headingText);
  if (!normHeading) return true;

  const normStrippedHeading = normalizeForComparison(
    stripChapterPrefix(headingText, chapterNumber)
  );
  const normRawTitle = normalizeForComparison(rawChapTitle);
  const normCleanTitle = normalizeForComparison(cleanChapTitle);

  if (
    normHeading === normRawTitle ||
    (normCleanTitle && normHeading === normCleanTitle) ||
    (normStrippedHeading &&
      normCleanTitle &&
      normStrippedHeading === normCleanTitle) ||
    (normStrippedHeading && normStrippedHeading === normRawTitle)
  ) {
    return true;
  }

  if (
    chapterNumber === 0 &&
    /^(introduction|intro|preface|prologue|foreword)$/.test(normHeading)
  ) {
    return true;
  }

  if (
    chapterNumber > 0 &&
    (normHeading === `chapter ${chapterNumber}` ||
      normHeading === `ch ${chapterNumber}`)
  ) {
    return true;
  }

  if (
    normCleanTitle.length >= 10 &&
    (normHeading.includes(normCleanTitle) ||
      normCleanTitle.includes(normHeading)) &&
    Math.min(normHeading.length, normCleanTitle.length) /
      Math.max(normHeading.length, normCleanTitle.length) >=
      0.7
  ) {
    return true;
  }

  return false;
}

function parseInlineMarkdown(
  text: string,
  baseStyle: InlineStyle = 'normal'
): StyledRun[] {
  const clean = typographizeUnicode(text).replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  const runs: StyledRun[] = [];
  const pattern =
    /(\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*|__[^_]+__|\*[^*\n]+\*|_[^_\n]+_|`[^`]+`)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(clean)) !== null) {
    if (match.index > lastIndex) {
      runs.push({ text: clean.slice(lastIndex, match.index), style: baseStyle });
    }

    const token = match[0];
    if (token.startsWith('***') && token.endsWith('***')) {
      runs.push({ text: token.slice(3, -3), style: 'bolditalic' });
    } else if (
      (token.startsWith('**') && token.endsWith('**')) ||
      (token.startsWith('__') && token.endsWith('__'))
    ) {
      const nextStyle: InlineStyle =
        baseStyle === 'italic' || baseStyle === 'bolditalic'
          ? 'bolditalic'
          : 'bold';
      runs.push({ text: token.slice(2, -2), style: nextStyle });
    } else if (
      (token.startsWith('*') && token.endsWith('*')) ||
      (token.startsWith('_') && token.endsWith('_'))
    ) {
      const nextStyle: InlineStyle =
        baseStyle === 'bold' || baseStyle === 'bolditalic'
          ? 'bolditalic'
          : 'italic';
      runs.push({ text: token.slice(1, -1), style: nextStyle });
    } else if (token.startsWith('`') && token.endsWith('`')) {
      runs.push({ text: token.slice(1, -1), style: 'code' });
    } else {
      runs.push({ text: token, style: baseStyle });
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < clean.length) {
    runs.push({ text: clean.slice(lastIndex), style: baseStyle });
  }

  return runs.length > 0 ? runs : [{ text: clean, style: baseStyle }];
}

function buildTextRuns(
  text: string,
  baseStyle: InlineStyle = 'normal',
  options?: { color?: string; size?: number }
): TextRun[] {
  const styledRuns = parseInlineMarkdown(text, baseStyle);
  return styledRuns.map((run) => {
    const isBold = run.style === 'bold' || run.style === 'bolditalic';
    const isItalics = run.style === 'italic' || run.style === 'bolditalic';
    const isCode = run.style === 'code';

    return new TextRun({
      text: run.text,
      bold: isBold || undefined,
      italics: isItalics || undefined,
      font: isCode ? 'Courier New' : 'Georgia',
      size: options?.size,
      color: options?.color,
    });
  });
}

function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const lines = (markdown || '').replace(/\r\n/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let paraBuffer: string[] = [];
  let quoteBuffer: string[] = [];

  const flushPara = () => {
    if (paraBuffer.length > 0) {
      blocks.push({ type: 'paragraph', text: paraBuffer.join(' ').trim() });
      paraBuffer = [];
    }
  };

  const flushQuote = () => {
    if (quoteBuffer.length > 0) {
      blocks.push({ type: 'blockquote', text: quoteBuffer.join(' ').trim() });
      quoteBuffer = [];
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    if (!trimmed) {
      flushPara();
      flushQuote();
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,}|\*\s+\*\s+\*)$/.test(trimmed)) {
      flushPara();
      flushQuote();
      blocks.push({ type: 'hr' });
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      flushPara();
      flushQuote();
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length,
        text: headingMatch[2].replace(/\s*#+\s*$/, '').trim(),
      });
      continue;
    }

    const quoteMatch = trimmed.match(/^>\s?(.*)$/);
    if (quoteMatch) {
      flushPara();
      quoteBuffer.push(quoteMatch[1].trim());
      continue;
    } else {
      flushQuote();
    }

    const ulMatch = trimmed.match(/^[-*+\u2022]\s+(.+)$/);
    if (ulMatch) {
      flushPara();
      blocks.push({ type: 'ul_item', text: ulMatch[1].trim() });
      continue;
    }

    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      flushPara();
      blocks.push({ type: 'ol_item', text: olMatch[1].trim() });
      continue;
    }

    paraBuffer.push(trimmed);
  }

  flushPara();
  flushQuote();

  return blocks;
}

function detectImageMime(base64: string): string {
  const trimmed = base64.trim();
  if (trimmed.startsWith('data:')) {
    const match = trimmed.match(/^data:([^;]+);base64,/);
    if (match) return match[1];
  }
  if (trimmed.startsWith('iVBOR')) return 'image/png';
  if (trimmed.startsWith('UklGR')) return 'image/webp';
  if (trimmed.startsWith('R0lGO')) return 'image/gif';
  return 'image/jpeg';
}

function toImageDataUri(base64: string): string {
  const trimmed = base64.trim();
  if (trimmed.startsWith('data:')) return trimmed;
  return `data:${detectImageMime(trimmed)};base64,${trimmed}`;
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(',')[1] || '';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function loadImageForDocx(base64: string): Promise<NormalizedDocxImage | null> {
  if (typeof Image === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          resolve(null);
          return;
        }
        const maxDim = 1400;
        const scale = Math.min(1, maxDim / Math.max(w, h));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(w * scale);
        canvas.height = Math.round(h * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.9);
        resolve({
          bytes: dataUrlToUint8Array(jpegDataUrl),
          width: canvas.width,
          height: canvas.height,
        });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = toImageDataUri(base64);
  });
}

/**
 * Builds a Reedsy-compatible OOXML (.docx) manuscript:
 * - Title page uses HeadingLevel.TITLE (never Heading 1) so Reedsy does not
 *   misinterpret the title page as Chapter 1.
 * - Every chapter starts with a Heading 1 + pageBreakBefore so Reedsy's
 *   importer automatically splits chapters cleanly.
 * - In-chapter subheadings use Heading 2 / Heading 3 so they never cause
 *   accidental chapter breaks on Reedsy.
 * - Scene breaks use centered "* * *" which Reedsy recognizes natively.
 */
export async function buildBookDocxDocument(
  outline: BookOutline,
  chapters: ChapterContent[],
  authorName?: string
): Promise<Document> {
  const safeTitle = typographizeUnicode(outline.title || 'Untitled Book');
  const safeDescription = typographizeUnicode(outline.description || '');
  const safeAuthor = typographizeUnicode((authorName || '').trim());

  const children: Paragraph[] = [];

  // --- 1. Title Page (Front Matter, no Heading 1 so Reedsy chapter split starts at Chapter 1) ---
  children.push(
    new Paragraph({
      heading: HeadingLevel.TITLE,
      alignment: AlignmentType.CENTER,
      spacing: { before: 2400, after: 320 },
      children: [
        new TextRun({
          text: safeTitle,
          bold: true,
          font: 'Georgia',
          size: 56, // 28pt
          color: '111827',
        }),
      ],
    })
  );

  if (safeAuthor) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 120, after: 480 },
        children: [
          new TextRun({
            text: `by ${safeAuthor}`,
            font: 'Georgia',
            size: 26, // 13pt
            color: '475569',
          }),
        ],
      })
    );
  }

  if (safeDescription) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 360, after: 240, line: 340 },
        indent: {
          left: convertInchesToTwip(0.5),
          right: convertInchesToTwip(0.5),
        },
        children: [
          new TextRun({
            text: safeDescription,
            italics: true,
            font: 'Georgia',
            size: 22, // 11pt
            color: '475569',
          }),
        ],
      })
    );
  }

  // --- 2. Chapters (each starts on a new page with Heading 1 for Reedsy auto-split) ---
  let orderedListInstance = 0;

  for (const chap of chapters) {
    const isIntro = chap.chapterNumber === 0;
    const rawTitle = (chap.title || '').trim();
    const cleanedTitle = stripChapterPrefix(rawTitle, chap.chapterNumber);
    const displayTitle = typographizeUnicode(cleanedTitle);

    const chapterHeadingText = isIntro
      ? displayTitle
        ? `Introduction: ${displayTitle}`
        : 'Introduction'
      : displayTitle
        ? `Chapter ${chap.chapterNumber}: ${displayTitle}`
        : `Chapter ${chap.chapterNumber}`;

    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        pageBreakBefore: true,
        spacing: { before: 480, after: 360 },
        children: [
          new TextRun({
            text: chapterHeadingText,
            bold: true,
            font: 'Georgia',
            size: 36, // 18pt
            color: '111827',
          }),
        ],
      })
    );

    // Optional chapter illustration
    if (chap.image) {
      const normalizedImg = await loadImageForDocx(chap.image);
      if (normalizedImg) {
        const maxWidthPx = 460;
        const maxHeightPx = 320;
        const ratio = Math.min(
          1,
          maxWidthPx / normalizedImg.width,
          maxHeightPx / normalizedImg.height
        );
        const drawW = Math.max(1, Math.round(normalizedImg.width * ratio));
        const drawH = Math.max(1, Math.round(normalizedImg.height * ratio));

        children.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 120, after: 280 },
            children: [
              new ImageRun({
                type: 'jpg',
                data: normalizedImg.bytes,
                transformation: {
                  width: drawW,
                  height: drawH,
                },
              }),
            ],
          })
        );
      }
    }

    const cleanedMarkdown = stripLeadingDuplicateHeading(
      chap.content || '',
      rawTitle,
      chap.chapterNumber
    );
    const blocks = parseMarkdownBlocks(cleanedMarkdown);

    let seenNonHeadingBlock = false;
    let inOrderedList = false;

    for (const block of blocks) {
      if (block.type !== 'ol_item') {
        inOrderedList = false;
      }

      if (block.type === 'hr') {
        seenNonHeadingBlock = true;
        children.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 280, after: 280 },
            children: [
              new TextRun({
                text: '* * *',
                font: 'Georgia',
                size: 24,
                color: '64748B',
              }),
            ],
          })
        );
        continue;
      }

      if (block.type === 'heading') {
        const cleanHeading = typographizeUnicode(
          block.text.replace(/\*\*/g, '').replace(/\*/g, '')
        );

        if (
          !seenNonHeadingBlock &&
          isDuplicateOpeningHeading(
            cleanHeading,
            rawTitle,
            cleanedTitle,
            chap.chapterNumber
          )
        ) {
          continue;
        }

        // Never emit Heading 1 inside chapter body so Reedsy does not split mid-chapter
        const headingLevel =
          block.level <= 2 ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_3;
        const headingSize = block.level <= 2 ? 28 : 25;

        children.push(
          new Paragraph({
            heading: headingLevel,
            keepNext: true,
            spacing: { before: 320, after: 140 },
            children: [
              new TextRun({
                text: cleanHeading,
                bold: true,
                font: 'Georgia',
                size: headingSize,
                color: '111827',
              }),
            ],
          })
        );
        continue;
      }

      seenNonHeadingBlock = true;

      if (block.type === 'blockquote') {
        children.push(
          new Paragraph({
            indent: {
              left: convertInchesToTwip(0.5),
              right: convertInchesToTwip(0.35),
            },
            border: {
              left: {
                color: '94A3B8',
                space: 12,
                style: BorderStyle.SINGLE,
                size: 12,
              },
            },
            spacing: { before: 160, after: 200, line: 340 },
            children: buildTextRuns(block.text, 'italic', {
              color: '475569',
              size: 23,
            }),
          })
        );
        continue;
      }

      if (block.type === 'ul_item') {
        children.push(
          new Paragraph({
            bullet: { level: 0 },
            spacing: { before: 40, after: 100, line: 340 },
            children: buildTextRuns(block.text, 'normal', {
              color: '1C1917',
              size: 24,
            }),
          })
        );
        continue;
      }

      if (block.type === 'ol_item') {
        if (!inOrderedList) {
          orderedListInstance += 1;
          inOrderedList = true;
        }
        children.push(
          new Paragraph({
            numbering: {
              reference: ORDERED_LIST_REF,
              level: 0,
              instance: orderedListInstance,
            },
            spacing: { before: 40, after: 100, line: 340 },
            children: buildTextRuns(block.text, 'normal', {
              color: '1C1917',
              size: 24,
            }),
          })
        );
        continue;
      }

      // Standard narrative paragraph
      children.push(
        new Paragraph({
          spacing: { after: 180, line: 360 },
          children: buildTextRuns(block.text, 'normal', {
            color: '1C1917',
            size: 24, // 12pt
          }),
        })
      );
    }
  }

  return new Document({
    title: safeTitle,
    creator: safeAuthor || 'Lore',
    description: safeDescription.slice(0, 250) || undefined,
    styles: {
      default: {
        document: {
          run: {
            font: 'Georgia',
            size: 24, // 12pt
            color: '1C1917',
          },
          paragraph: {
            spacing: { line: 360, after: 180 },
          },
        },
        heading1: {
          run: {
            font: 'Georgia',
            size: 36,
            bold: true,
            color: '111827',
          },
          paragraph: {
            spacing: { before: 480, after: 360 },
          },
        },
        heading2: {
          run: {
            font: 'Georgia',
            size: 28,
            bold: true,
            color: '111827',
          },
          paragraph: {
            spacing: { before: 320, after: 140 },
          },
        },
        heading3: {
          run: {
            font: 'Georgia',
            size: 25,
            bold: true,
            color: '111827',
          },
          paragraph: {
            spacing: { before: 260, after: 120 },
          },
        },
      },
    },
    numbering: {
      config: [
        {
          reference: ORDERED_LIST_REF,
          levels: [
            {
              level: 0,
              format: LevelFormat.DECIMAL,
              text: '%1.',
              alignment: AlignmentType.START,
              style: {
                paragraph: {
                  indent: {
                    left: convertInchesToTwip(0.5),
                    hanging: convertInchesToTwip(0.25),
                  },
                },
              },
            },
          ],
        },
      ],
    },
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: convertInchesToTwip(1),
              right: convertInchesToTwip(1),
              bottom: convertInchesToTwip(1),
              left: convertInchesToTwip(1),
            },
          },
        },
        children,
      },
    ],
  });
}

export async function exportBookToDocx(
  outline: BookOutline,
  chapters: ChapterContent[],
  authorName?: string,
  cloudOptions?: { user?: User; projectId?: string }
): Promise<{ fileName: string; driveExport: CloudExportRecord | null }> {
  const doc = await buildBookDocxDocument(outline, chapters, authorName);
  const blob = await Packer.toBlob(doc);

  const safeFileName =
    (outline.title || 'book')
      .replace(/[^a-z0-9]/gi, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '')
      .substring(0, 40) || 'book';

  const fileName = `${safeFileName}.docx`;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  let driveExport: CloudExportRecord | null = null;
  if (cloudOptions?.user) {
    try {
      const base64Data = await blobToBase64(blob);
      driveExport = await CloudService.saveExportFile(cloudOptions.user, {
        fileName,
        mimeType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        base64Data,
        category: 'docx',
        projectId: cloudOptions.projectId,
        projectTitle: outline.title || 'Untitled Manuscript',
      });
    } catch (err) {
      console.warn('Could not back up DOCX to Google Drive:', err);
    }
  }

  return { fileName, driveExport };
}
