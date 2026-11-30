import { jsPDF } from 'jspdf';
import { BookOutline, ChapterContent, CloudExportRecord, User } from '../types';
import { CloudService, jsPdfToBase64 } from './cloud';

// Standard 6" x 9" US Trade Paperback dimensions (in mm)
const PAGE_WIDTH = 152.4;
const PAGE_HEIGHT = 228.6;
const MARGIN_X = 20;
const MARGIN_TOP = 21;
const MARGIN_BOTTOM = 20;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2; // 112.4mm (~65 chars/line at 10.5pt)
const MAX_Y = PAGE_HEIGHT - MARGIN_BOTTOM; // 208.6mm

const BODY_FONT_SIZE = 10.5;
const BODY_LINE_HEIGHT = 4.95;
const FIRST_LINE_INDENT = 5.2;
const INDENTED_PARA_GAP = 1.2;
const UNINDENTED_PARA_GAP = 2.6;
const MAX_JUSTIFY_GAP_EXTRA_MM = 1.35;

type FontStyle = 'normal' | 'bold' | 'italic' | 'bolditalic';

interface TextRun {
  text: string;
  style: FontStyle;
}

interface NormalizedImage {
  dataUrl: string;
  width: number;
  height: number;
}

interface TocEntry {
  label: string;
  title: string;
  printedPage: number;
}

interface PageMeta {
  isChapterStart: boolean;
  chapterTitle: string;
}

type MarkdownBlock =
  | { type: 'heading'; level: number; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'blockquote'; text: string }
  | { type: 'list_item'; marker: string; text: string }
  | { type: 'hr' };

// Characters safely encoded by jsPDF built-in standard fonts (WinAnsiEncoding)
const WINANSI_UNICODE_ALLOWED = new Set([
  '\u2013', // en-dash
  '\u2014', // em-dash
  '\u2018', // left single quote
  '\u2019', // right single quote / apostrophe
  '\u201C', // left double quote
  '\u201D', // right double quote
  '\u2022', // bullet
  '\u2026', // ellipsis
]);

export function typographizeText(raw: string): string {
  let s = raw
    .replace(/\r\n/g, '\n')
    .replace(/\u00A0/g, ' ')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    // Normalize rare quote variants into standard WinAnsi curly quotes
    .replace(/[\u201A\u201B]/g, '\u2019')
    .replace(/[\u201E\u201F]/g, '\u201D')
    // Convert ASCII double hyphens and ellipses into true typographic glyphs
    .replace(/\s*--\s*/g, '\u2014')
    .replace(/\.\.\./g, '\u2026');

  // Convert straight double quotes to typographic curly quotes
  s = s.replace(/(^|[\s(\[{\u2014\u2013])"(?=\S)/g, '$1\u201C');
  s = s.replace(/"/g, '\u201D');

  // Convert straight single quotes / apostrophes to typographic curly quotes
  s = s.replace(/(^|[\s(\[{\u2014\u2013\u201C])'(?=\S)/g, '$1\u2018');
  s = s.replace(/'/g, '\u2019');

  // Filter out any characters outside Latin-1 / WinAnsi printable range
  let out = '';
  for (const ch of s) {
    const code = ch.charCodeAt(0);
    if (
      code === 0x09 ||
      code === 0x0a ||
      (code >= 0x20 && code <= 0x7e) ||
      (code >= 0xa0 && code <= 0xff) ||
      WINANSI_UNICODE_ALLOWED.has(ch)
    ) {
      out += ch;
    }
  }
  return out;
}

/**
 * Strips redundant prefixes like "Introduction: ..." or "Chapter 1: ..."
 * when the chapter eyebrow already renders "INTRODUCTION" or "CHAPTER 1".
 */
export function stripChapterPrefix(title: string, chapterNumber: number): string {
  const trimmed = (title || '').trim();
  if (!trimmed) return '';

  if (chapterNumber === 0) {
    if (/^(introduction|intro|preface|prologue|foreword)\s*$/i.test(trimmed)) {
      return '';
    }
    const stripped = trimmed.replace(
      /^(introduction|intro|preface|prologue|foreword)\s*[:\-–—]\s*/i,
      ''
    );
    return stripped.trim() || trimmed;
  }

  const numRegex = new RegExp(
    `^(?:chapter|ch\\.?)\\s*(?:${chapterNumber}|[ivxlcdm]+|[a-z]+)\\s*(?:[:\\-–—.]\\s*|$)`,
    'i'
  );
  const match = trimmed.match(numRegex);
  if (match) {
    const remainder = trimmed.slice(match[0].length).trim();
    // If title was literally "Chapter 1" with no subtitle, return empty string
    if (!remainder) return '';
    // Only strip word-based numbers ("Chapter One:") when followed by punctuation
    const matchedText = match[0];
    const hasDigits = /\d/.test(matchedText);
    const hasPunct = /[:\-–—.]/.test(matchedText);
    if (hasDigits || hasPunct) {
      return remainder;
    }
  }

  // Also handle leading "1. Title" or "1: Title"
  const leadingNum = new RegExp(`^${chapterNumber}\\s*[:.\\-–—]\\s+`);
  if (leadingNum.test(trimmed)) {
    return trimmed.replace(leadingNum, '').trim();
  }

  return trimmed;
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

  // Exact match against raw or stripped chapter title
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

  // Bare label match ("Introduction", "Chapter 1", etc.)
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

  // High-overlap prefix match (catches minor subtitle/punctuation drift)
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

/**
 * Strips leading duplicate markdown heading lines from chapter content
 * (used by both the on-screen reader and the PDF exporter).
 */
export function stripLeadingDuplicateHeading(
  markdown: string,
  rawChapTitle: string,
  chapterNumber: number
): string {
  const cleanChapTitle = stripChapterPrefix(rawChapTitle, chapterNumber);
  const lines = (markdown || '').replace(/\r\n/g, '\n').split('\n');
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      i++;
      continue;
    }

    const headingMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
    if (headingMatch) {
      const text = headingMatch[1].replace(/\s*#+\s*$/, '').trim();
      if (isDuplicateOpeningHeading(text, rawChapTitle, cleanChapTitle, chapterNumber)) {
        i++;
        continue;
      }
    }

    // Also catch a standalone bold-only opening line duplicating the title
    const boldLineMatch = trimmed.match(/^\*\*(.+)\*\*$/);
    if (boldLineMatch) {
      const text = boldLineMatch[1].trim();
      if (isDuplicateOpeningHeading(text, rawChapTitle, cleanChapTitle, chapterNumber)) {
        i++;
        continue;
      }
    }

    break;
  }

  return lines.slice(i).join('\n').trimStart();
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

function loadImageForPdf(base64: string): Promise<NormalizedImage | null> {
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
        const maxDim = 1800;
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
        const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
        resolve({ dataUrl, width: canvas.width, height: canvas.height });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = toImageDataUri(base64);
  });
}

function parseInlineMarkdown(text: string, baseStyle: FontStyle = 'normal'): TextRun[] {
  const clean = typographizeText(text).replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  const runs: TextRun[] = [];
  const pattern = /(\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*|__[^_]+__|\*[^*\n]+\*|_[^_\n]+_|`[^`]+`)/g;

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
      const nextStyle: FontStyle =
        baseStyle === 'italic' || baseStyle === 'bolditalic' ? 'bolditalic' : 'bold';
      runs.push({ text: token.slice(2, -2), style: nextStyle });
    } else if (
      (token.startsWith('*') && token.endsWith('*')) ||
      (token.startsWith('_') && token.endsWith('_'))
    ) {
      const nextStyle: FontStyle =
        baseStyle === 'bold' || baseStyle === 'bolditalic' ? 'bolditalic' : 'italic';
      runs.push({ text: token.slice(1, -1), style: nextStyle });
    } else if (token.startsWith('`') && token.endsWith('`')) {
      runs.push({ text: token.slice(1, -1), style: baseStyle });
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

function wrapStyledRuns(
  doc: jsPDF,
  runs: TextRun[],
  firstLineMaxWidth: number,
  restLinesMaxWidth: number,
  fontSize: number
): TextRun[][] {
  doc.setFontSize(fontSize);

  const tokens: TextRun[] = [];
  for (const run of runs) {
    const parts = run.text.split(/(\s+)/);
    for (const part of parts) {
      if (part.length > 0) {
        tokens.push({
          text: /^\s+$/.test(part) ? ' ' : part,
          style: run.style,
        });
      }
    }
  }

  const lines: TextRun[][] = [];
  let currentLine: TextRun[] = [];
  let currentWidth = 0;

  const getMaxWidth = () =>
    lines.length === 0 ? firstLineMaxWidth : restLinesMaxWidth;

  const measure = (text: string, style: FontStyle) => {
    doc.setFont('times', style);
    return doc.getTextWidth(text);
  };

  for (const token of tokens) {
    const isWhitespace = token.text === ' ';

    if (isWhitespace && currentLine.length === 0) {
      continue;
    }

    const maxWidth = getMaxWidth();
    const tokenWidth = measure(token.text, token.style);

    if (currentWidth + tokenWidth <= maxWidth) {
      currentLine.push(token);
      currentWidth += tokenWidth;
      continue;
    }

    if (currentLine.length > 0) {
      while (
        currentLine.length > 0 &&
        currentLine[currentLine.length - 1].text === ' '
      ) {
        currentLine.pop();
      }
      if (currentLine.length > 0) {
        lines.push(currentLine);
      }
      currentLine = [];
      currentWidth = 0;
    }

    if (isWhitespace) {
      continue;
    }

    const nextMaxWidth = getMaxWidth();
    if (tokenWidth > nextMaxWidth) {
      let chunk = '';
      for (const ch of token.text) {
        const test = chunk + ch;
        if (measure(test, token.style) > nextMaxWidth && chunk.length > 0) {
          lines.push([{ text: chunk, style: token.style }]);
          chunk = ch;
        } else {
          chunk = test;
        }
      }
      if (chunk.length > 0) {
        currentLine = [{ text: chunk, style: token.style }];
        currentWidth = measure(chunk, token.style);
      }
    } else {
      currentLine = [token];
      currentWidth = tokenWidth;
    }
  }

  if (currentLine.length > 0) {
    while (
      currentLine.length > 0 &&
      currentLine[currentLine.length - 1].text === ' '
    ) {
      currentLine.pop();
    }
    if (currentLine.length > 0) {
      lines.push(currentLine);
    }
  }

  return lines;
}

function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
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
      blocks.push({ type: 'list_item', marker: '\u2022', text: ulMatch[1].trim() });
      continue;
    }

    const olMatch = trimmed.match(/^(\d+\.)\s+(.+)$/);
    if (olMatch) {
      flushPara();
      blocks.push({
        type: 'list_item',
        marker: olMatch[1],
        text: olMatch[2].trim(),
      });
      continue;
    }

    paraBuffer.push(trimmed);
  }

  flushPara();
  flushQuote();

  return blocks;
}

function truncateTextToWidth(
  doc: jsPDF,
  text: string,
  maxWidth: number
): string {
  if (doc.getTextWidth(text) <= maxWidth) return text;
  let cut = text;
  while (cut.length > 3 && doc.getTextWidth(`${cut}\u2026`) > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return `${cut.trimEnd()}\u2026`;
}

/**
 * Splits a centered display title into visually balanced lines so no single
 * orphaned word sits alone on the last line when avoidable.
 */
function splitBalancedTitle(
  doc: jsPDF,
  text: string,
  maxWidth: number
): string[] {
  const rawLines: string[] = doc.splitTextToSize(text, maxWidth);
  if (rawLines.length <= 1) return rawLines;

  // Binary-search the tightest width that keeps the exact same line count
  // so lines have balanced lengths (classic book-title typography)
  let lo = maxWidth * 0.55;
  let hi = maxWidth;
  let best = rawLines;
  for (let iter = 0; iter < 8; iter++) {
    const mid = (lo + hi) / 2;
    const candidate: string[] = doc.splitTextToSize(text, mid);
    if (candidate.length <= rawLines.length) {
      best = candidate;
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return best;
}

/**
 * Builds the publication-grade jsPDF document (exported for both browser download
 * and automated layout testing).
 */
export async function buildBookPdfDocument(
  outline: BookOutline,
  chapters: ChapterContent[],
  authorName?: string
): Promise<jsPDF> {
  const doc = new jsPDF({
    unit: 'mm',
    format: [PAGE_WIDTH, PAGE_HEIGHT],
    orientation: 'portrait',
    compress: true,
  });

  const safeTitle = typographizeText(outline.title || 'Untitled Book');
  const safeDescription = typographizeText(outline.description || '');
  const safeAuthor = typographizeText((authorName || '').trim());

  doc.setProperties({
    title: safeTitle,
    author: safeAuthor || undefined,
    subject: safeDescription.slice(0, 200) || undefined,
    creator: 'Lore',
  });

  // Preload cover & chapter images with accurate aspect ratios and normalized JPEG encoding
  const coverImg = outline.coverImage
    ? await loadImageForPdf(outline.coverImage)
    : null;

  const chapterImages = new Map<number, NormalizedImage | null>();
  for (const chap of chapters) {
    if (chap.image) {
      chapterImages.set(chap.chapterNumber, await loadImageForPdf(chap.image));
    }
  }

  let hasStartedFirstPage = false;
  const ensurePage = () => {
    if (!hasStartedFirstPage) {
      hasStartedFirstPage = true;
    } else {
      doc.addPage([PAGE_WIDTH, PAGE_HEIGHT], 'portrait');
    }
  };

  // --- 1. Dedicated Cover Page (if cover art exists) ---
  if (coverImg) {
    ensurePage();
    const coverMargin = 6;
    const maxCoverW = PAGE_WIDTH - coverMargin * 2;
    const maxCoverH = PAGE_HEIGHT - coverMargin * 2;
    const ratio = Math.min(maxCoverW / coverImg.width, maxCoverH / coverImg.height);
    const drawW = coverImg.width * ratio;
    const drawH = coverImg.height * ratio;
    const x = (PAGE_WIDTH - drawW) / 2;
    const y = (PAGE_HEIGHT - drawH) / 2;

    doc.addImage(coverImg.dataUrl, 'JPEG', x, y, drawW, drawH, undefined, 'FAST');
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.rect(x, y, drawW, drawH);
  }

  // --- 2. Classic Trade Book Title Page ---
  ensurePage();
  {
    const titleFontSize =
      safeTitle.length > 52 ? 20 : safeTitle.length > 30 ? 23 : 26;
    doc.setFont('times', 'bold');
    doc.setFontSize(titleFontSize);

    const titleLines = splitBalancedTitle(doc, safeTitle, CONTENT_WIDTH - 6);
    const titleLineHeight = titleFontSize * 0.43;
    const titleBlockHeight = titleLines.length * titleLineHeight;

    doc.setFont('times', 'italic');
    doc.setFontSize(10);
    const descLines: string[] = safeDescription
      ? doc.splitTextToSize(safeDescription, CONTENT_WIDTH - 16)
      : [];
    const descLineHeight = 5.1;
    const descBlockHeight = descLines.length * descLineHeight;

    const totalBlockHeight =
      titleBlockHeight +
      (safeAuthor ? 14 : 0) +
      (descLines.length > 0 ? 18 + descBlockHeight : 0);

    // Optical upper-middle balance (~42% down page)
    let cursorY = Math.max(48, (PAGE_HEIGHT - totalBlockHeight) * 0.42);

    // Fine ornament above title
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.35);
    doc.line(PAGE_WIDTH / 2 - 12, cursorY - 11, PAGE_WIDTH / 2 + 12, cursorY - 11);

    // Title
    doc.setFont('times', 'bold');
    doc.setFontSize(titleFontSize);
    doc.setTextColor(17, 24, 39);
    for (const line of titleLines) {
      doc.text(line, PAGE_WIDTH / 2, cursorY, { align: 'center' });
      cursorY += titleLineHeight;
    }

    // Author credit
    if (safeAuthor) {
      cursorY += 5;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(71, 85, 105);
      doc.text(`BY ${safeAuthor.toUpperCase()}`, PAGE_WIDTH / 2, cursorY, {
        align: 'center',
        charSpace: 1.2,
      });
      cursorY += 8;
    }

    // Synopsis
    if (descLines.length > 0) {
      cursorY += 4;
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.25);
      doc.line(PAGE_WIDTH / 2 - 18, cursorY, PAGE_WIDTH / 2 + 18, cursorY);
      cursorY += 10;

      doc.setFont('times', 'italic');
      doc.setFontSize(10);
      doc.setTextColor(71, 85, 105);
      for (const line of descLines) {
        if (cursorY > MAX_Y - 16) break;
        doc.text(line, PAGE_WIDTH / 2, cursorY, { align: 'center' });
        cursorY += descLineHeight;
      }
    }

    // Colophon
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);
    doc.text('LORE EDITION', PAGE_WIDTH / 2, PAGE_HEIGHT - 18, {
      align: 'center',
      charSpace: 1.6,
    });
  }

  // --- 3. Reserve Table of Contents Page(s) ---
  const TOC_ROWS_PER_PAGE = 21;
  const tocPageCount =
    chapters.length > 0
      ? Math.max(1, Math.ceil(chapters.length / TOC_ROWS_PER_PAGE))
      : 0;
  let tocStartPage = 0;

  if (tocPageCount > 0) {
    for (let i = 0; i < tocPageCount; i++) {
      ensurePage();
      if (i === 0) tocStartPage = doc.getNumberOfPages();
    }
  }

  // --- 4. Render Chapters ---
  const bodyStartPage = doc.getNumberOfPages() + 1;
  const tocEntries: TocEntry[] = [];
  const pageMetaMap = new Map<number, PageMeta>();

  let currentY = MARGIN_TOP;
  let activeChapterTitle = '';

  const startBodyPage = (isChapterStart: boolean, chapterTitle: string) => {
    doc.addPage([PAGE_WIDTH, PAGE_HEIGHT], 'portrait');
    const pageNum = doc.getNumberOfPages();
    pageMetaMap.set(pageNum, { isChapterStart, chapterTitle });
    currentY = MARGIN_TOP;
  };

  const ensureSpace = (neededMm: number) => {
    if (currentY + neededMm > MAX_Y) {
      startBodyPage(false, activeChapterTitle);
    }
  };

  const renderLine = (
    line: TextRun[],
    startX: number,
    y: number,
    maxWidth: number,
    shouldJustify: boolean
  ) => {
    let extraPerSpace = 0;

    if (shouldJustify) {
      let spaceCount = 0;
      let naturalWidth = 0;
      for (const run of line) {
        doc.setFont('times', run.style);
        naturalWidth += doc.getTextWidth(run.text);
        if (run.text === ' ') {
          spaceCount++;
        }
      }
      const remaining = maxWidth - naturalWidth;
      if (
        spaceCount >= 3 &&
        remaining > 0.2 &&
        remaining / spaceCount <= MAX_JUSTIFY_GAP_EXTRA_MM
      ) {
        extraPerSpace = remaining / spaceCount;
      }
    }

    let cursorX = startX;
    for (const run of line) {
      doc.setFont('times', run.style);
      const w = doc.getTextWidth(run.text);
      if (run.text === ' ') {
        cursorX += w + extraPerSpace;
      } else {
        doc.text(run.text, cursorX, y);
        cursorX += w;
      }
    }
  };

  const renderStyledParagraph = (
    text: string,
    options: {
      x?: number;
      maxWidth?: number;
      firstLineIndent?: number;
      fontSize?: number;
      lineHeight?: number;
      baseStyle?: FontStyle;
      color?: [number, number, number];
      gapAfter?: number;
      justify?: boolean;
      drawLeftBar?: boolean;
      prefixMarker?: string;
    } = {}
  ) => {
    const x = options.x ?? MARGIN_X;
    const maxWidth = options.maxWidth ?? CONTENT_WIDTH;
    const firstLineIndent = options.firstLineIndent ?? 0;
    const fontSize = options.fontSize ?? BODY_FONT_SIZE;
    const lineHeight = options.lineHeight ?? BODY_LINE_HEIGHT;
    const baseStyle = options.baseStyle ?? 'normal';
    const [r, g, b] = options.color ?? [28, 25, 23];
    const gapAfter = options.gapAfter ?? UNINDENTED_PARA_GAP;
    const justify = options.justify ?? false;

    const runs = parseInlineMarkdown(text, baseStyle);
    const wrappedLines = wrapStyledRuns(
      doc,
      runs,
      maxWidth - firstLineIndent,
      maxWidth,
      fontSize
    );

    if (wrappedLines.length === 0) return;

    // Orphan prevention: don't leave a lone first line at the bottom of a page
    if (wrappedLines.length >= 2 && currentY + lineHeight * 2 > MAX_Y) {
      startBodyPage(false, activeChapterTitle);
    }

    doc.setFontSize(fontSize);
    doc.setTextColor(r, g, b);

    for (let lineIdx = 0; lineIdx < wrappedLines.length; lineIdx++) {
      const remainingLines = wrappedLines.length - lineIdx;

      // Widow prevention: when 2 lines remain and only 1 fits, move both to next page
      if (
        remainingLines === 2 &&
        lineIdx > 0 &&
        currentY + lineHeight <= MAX_Y &&
        currentY + lineHeight * 2 > MAX_Y
      ) {
        startBodyPage(false, activeChapterTitle);
        doc.setFontSize(fontSize);
        doc.setTextColor(r, g, b);
      } else if (currentY + lineHeight > MAX_Y) {
        startBodyPage(false, activeChapterTitle);
        doc.setFontSize(fontSize);
        doc.setTextColor(r, g, b);
      }

      if (options.drawLeftBar) {
        doc.setDrawColor(148, 163, 184);
        doc.setLineWidth(0.55);
        doc.line(x - 4, currentY - 3.3, x - 4, currentY + 1.3);
      }

      if (lineIdx === 0 && options.prefixMarker) {
        doc.setFont('times', 'bold');
        doc.text(options.prefixMarker, x - 5.2, currentY);
      }

      const isFirst = lineIdx === 0;
      const isLast = lineIdx === wrappedLines.length - 1;
      const lineStartX = isFirst ? x + firstLineIndent : x;
      const lineMaxW = isFirst ? maxWidth - firstLineIndent : maxWidth;

      renderLine(
        wrappedLines[lineIdx],
        lineStartX,
        currentY,
        lineMaxW,
        justify && !isLast
      );

      currentY += lineHeight;
    }

    currentY += gapAfter;
  };

  for (const chap of chapters) {
    const isIntro = chap.chapterNumber === 0;
    const chapterLabel = isIntro ? 'INTRODUCTION' : `CHAPTER ${chap.chapterNumber}`;
    const rawTitle = (chap.title || '').trim();
    const cleanedTitle = stripChapterPrefix(rawTitle, chap.chapterNumber);
    const displayChapTitle = typographizeText(cleanedTitle);
    const headerAndTocTitle =
      displayChapTitle || typographizeText(isIntro ? 'Introduction' : `Chapter ${chap.chapterNumber}`);
    activeChapterTitle = headerAndTocTitle;

    startBodyPage(true, headerAndTocTitle);

    const printedPage = doc.getNumberOfPages() - bodyStartPage + 1;
    tocEntries.push({
      label: isIntro ? 'Intro' : `Ch. ${chap.chapterNumber}`,
      title: headerAndTocTitle,
      printedPage,
    });

    // Classic trade-book chapter drop
    currentY = MARGIN_TOP + 16;

    // Eyebrow label
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(chapterLabel, PAGE_WIDTH / 2, currentY, {
      align: 'center',
      charSpace: 1.8,
    });
    currentY += 8.5;

    // Cleaned chapter title (only when distinct from eyebrow label)
    if (displayChapTitle) {
      const chapTitleSize = displayChapTitle.length > 52 ? 16 : 18.5;
      const chapTitleLH = chapTitleSize * 0.43;
      doc.setFont('times', 'bold');
      doc.setFontSize(chapTitleSize);
      doc.setTextColor(17, 24, 39);

      const chapTitleLines = splitBalancedTitle(
        doc,
        displayChapTitle,
        CONTENT_WIDTH - 6
      );
      for (const line of chapTitleLines) {
        doc.text(line, PAGE_WIDTH / 2, currentY, { align: 'center' });
        currentY += chapTitleLH;
      }
    }

    // Subtle centered ornamental hairline
    currentY += 3;
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    doc.line(PAGE_WIDTH / 2 - 14, currentY, PAGE_WIDTH / 2 + 14, currentY);
    currentY += 10.5;

    // Chapter illustration (if present)
    const chapImg = chapterImages.get(chap.chapterNumber);
    if (chapImg) {
      const maxImgW = CONTENT_WIDTH;
      const maxImgH = 66;
      const ratio = Math.min(maxImgW / chapImg.width, maxImgH / chapImg.height);
      const drawW = chapImg.width * ratio;
      const drawH = chapImg.height * ratio;

      ensureSpace(drawH + 9);

      const x = (PAGE_WIDTH - drawW) / 2;
      doc.addImage(chapImg.dataUrl, 'JPEG', x, currentY, drawW, drawH, undefined, 'FAST');
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.2);
      doc.rect(x, currentY, drawW, drawH);
      currentY += drawH + 9;
    }

    // Chapter Markdown content (deduplicated against chapter title)
    const cleanedMarkdown = stripLeadingDuplicateHeading(
      chap.content || '',
      rawTitle,
      chap.chapterNumber
    );
    const blocks = parseMarkdownBlocks(cleanedMarkdown);

    let isFirstParagraphInSection = true;
    let seenNonHeadingBlock = false;

    for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
      const block = blocks[bIdx];
      const nextBlock = blocks[bIdx + 1];

      if (block.type === 'hr') {
        seenNonHeadingBlock = true;
        ensureSpace(11);
        currentY += 2.5;
        doc.setFont('times', 'normal');
        doc.setFontSize(10.5);
        doc.setTextColor(148, 163, 184);
        doc.text('*   *   *', PAGE_WIDTH / 2, currentY, { align: 'center' });
        currentY += 7.5;
        isFirstParagraphInSection = true;
        continue;
      }

      if (block.type === 'heading') {
        const cleanHeading = typographizeText(
          block.text.replace(/\*\*/g, '').replace(/\*/g, '')
        );

        // Guard against any duplicate chapter heading before body text starts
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

        const hSize = block.level === 1 ? 13.5 : block.level === 2 ? 12.2 : 11;
        const hLineHeight = hSize * 0.45;
        doc.setFont('times', 'bold');
        doc.setFontSize(hSize);
        const hLines: string[] = doc.splitTextToSize(cleanHeading, CONTENT_WIDTH);
        const topSpace = currentY > MARGIN_TOP + 2 ? 5.5 : 0;
        const totalNeeded =
          topSpace + hLines.length * hLineHeight + 2.6 + BODY_LINE_HEIGHT * 2;

        ensureSpace(totalNeeded);
        if (currentY > MARGIN_TOP + 2) {
          currentY += 5.5;
        }

        // Section headings are ALWAYS left-aligned (never justified)
        doc.setFont('times', 'bold');
        doc.setFontSize(hSize);
        doc.setTextColor(17, 24, 39);
        for (const line of hLines) {
          doc.text(line, MARGIN_X, currentY);
          currentY += hLineHeight;
        }
        currentY += 2.4;
        isFirstParagraphInSection = true;
        continue;
      }

      seenNonHeadingBlock = true;

      if (block.type === 'blockquote') {
        if (currentY > MARGIN_TOP + 2) {
          currentY += 1.8;
        }
        renderStyledParagraph(block.text, {
          x: MARGIN_X + 7,
          maxWidth: CONTENT_WIDTH - 10,
          fontSize: 10,
          lineHeight: 4.8,
          baseStyle: 'italic',
          color: [71, 85, 105],
          gapAfter: 3.6,
          justify: false,
          drawLeftBar: true,
        });
        isFirstParagraphInSection = true;
        continue;
      }

      if (block.type === 'list_item') {
        const isLastListItem = !nextBlock || nextBlock.type !== 'list_item';
        renderStyledParagraph(block.text, {
          x: MARGIN_X + 6.5,
          maxWidth: CONTENT_WIDTH - 6.5,
          fontSize: BODY_FONT_SIZE,
          lineHeight: BODY_LINE_HEIGHT,
          gapAfter: isLastListItem ? 3.2 : 1.6,
          justify: false,
          prefixMarker: block.marker,
        });
        if (isLastListItem) {
          isFirstParagraphInSection = true;
        }
        continue;
      }

      // Standard narrative body paragraph: classic book indent + smart micro-justification
      const nextIsBodyPara = nextBlock?.type === 'paragraph';
      renderStyledParagraph(block.text, {
        firstLineIndent: isFirstParagraphInSection ? 0 : FIRST_LINE_INDENT,
        gapAfter: nextIsBodyPara ? INDENTED_PARA_GAP : UNINDENTED_PARA_GAP,
        justify: true,
      });
      isFirstParagraphInSection = false;
    }
  }

  // --- 5. Populate Reserved Table of Contents Pages ---
  if (tocPageCount > 0 && tocEntries.length > 0) {
    for (let pageOffset = 0; pageOffset < tocPageCount; pageOffset++) {
      doc.setPage(tocStartPage + pageOffset);
      let y = MARGIN_TOP + 8;

      if (pageOffset === 0) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        doc.setTextColor(100, 116, 139);
        doc.text('CONTENTS', PAGE_WIDTH / 2, y, {
          align: 'center',
          charSpace: 2.0,
        });
        y += 6.5;

        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.25);
        doc.line(MARGIN_X, y, PAGE_WIDTH - MARGIN_X, y);
        y += 10;
      }

      const slice = tocEntries.slice(
        pageOffset * TOC_ROWS_PER_PAGE,
        (pageOffset + 1) * TOC_ROWS_PER_PAGE
      );

      for (const entry of slice) {
        const pageStr = String(entry.printedPage);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(100, 116, 139);
        doc.text(entry.label.toUpperCase(), MARGIN_X, y);

        const titleStartX = MARGIN_X + 14.5;
        doc.setFont('times', 'normal');
        doc.setFontSize(10.2);
        doc.setTextColor(17, 24, 39);

        const pageNumWidth = doc.getTextWidth(pageStr);
        const maxTitleWidth = CONTENT_WIDTH - 14.5 - pageNumWidth - 8;
        const displayTitle = truncateTextToWidth(doc, entry.title, maxTitleWidth);
        doc.text(displayTitle, titleStartX, y);

        // Delicate dotted leader
        const titleEndX = titleStartX + doc.getTextWidth(displayTitle) + 2.5;
        const pageNumX = PAGE_WIDTH - MARGIN_X - pageNumWidth;
        if (pageNumX - titleEndX > 4.5) {
          doc.setDrawColor(203, 213, 225);
          doc.setLineWidth(0.2);
          doc.setLineDashPattern([0.5, 1.5], 0);
          doc.line(titleEndX, y - 0.4, pageNumX - 2.5, y - 0.4);
          doc.setLineDashPattern([], 0);
        }

        doc.setFont('times', 'normal');
        doc.setFontSize(10);
        doc.setTextColor(71, 85, 105);
        doc.text(pageStr, PAGE_WIDTH - MARGIN_X, y, { align: 'right' });

        y += 7.4;
      }
    }
  }

  // --- 6. Add Mirrored Running Headers & Page Numbers Across Body Pages ---
  const totalPages = doc.getNumberOfPages();
  for (let p = bodyStartPage; p <= totalPages; p++) {
    doc.setPage(p);
    const meta = pageMetaMap.get(p);
    const printedNumber = p - bodyStartPage + 1;

    // Mirrored running header on continuation pages (verso = Book Title, recto = Chapter Title)
    if (meta && !meta.isChapterStart) {
      doc.setFont('times', 'italic');
      doc.setFontSize(7.8);
      doc.setTextColor(120, 132, 148);

      const isEvenPrintedPage = printedNumber % 2 === 0;
      if (isEvenPrintedPage) {
        const headerText = truncateTextToWidth(doc, safeTitle, CONTENT_WIDTH * 0.82);
        doc.text(headerText, MARGIN_X, 12.5);
      } else {
        const headerText = truncateTextToWidth(
          doc,
          meta.chapterTitle,
          CONTENT_WIDTH * 0.82
        );
        doc.text(headerText, PAGE_WIDTH - MARGIN_X, 12.5, { align: 'right' });
      }

      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.18);
      doc.line(MARGIN_X, 14.5, PAGE_WIDTH - MARGIN_X, 14.5);
    }

    // Centered page number in footer
    doc.setFont('times', 'normal');
    doc.setFontSize(8.8);
    doc.setTextColor(100, 116, 139);
    doc.text(String(printedNumber), PAGE_WIDTH / 2, PAGE_HEIGHT - 10.5, {
      align: 'center',
    });
  }

  return doc;
}

export async function exportBookToPdf(
  outline: BookOutline,
  chapters: ChapterContent[],
  authorName?: string,
  cloudOptions?: { user?: User; projectId?: string }
): Promise<{ fileName: string; driveExport: CloudExportRecord | null }> {
  const doc = await buildBookPdfDocument(outline, chapters, authorName);

  const safeFileName =
    (outline.title || 'book')
      .replace(/[^a-z0-9]/gi, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '')
      .substring(0, 40) || 'book';

  const fileName = `${safeFileName}.pdf`;
  doc.save(fileName);

  let driveExport: CloudExportRecord | null = null;
  if (cloudOptions?.user) {
    try {
      const base64Data = await jsPdfToBase64(doc);
      driveExport = await CloudService.saveExportFile(cloudOptions.user, {
        fileName,
        mimeType: 'application/pdf',
        base64Data,
        category: 'pdf',
        projectId: cloudOptions.projectId,
        projectTitle: outline.title || 'Untitled Manuscript',
      });
    } catch (err) {
      console.warn('Could not back up PDF to Google Drive:', err);
    }
  }

  return { fileName, driveExport };
}
