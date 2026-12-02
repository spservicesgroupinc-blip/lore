import { jsPDF } from 'jspdf';
import {
  AlignmentType,
  convertInchesToTwip,
  Document,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  TextRun,
} from 'docx';
import {
  BookProject,
  ChildrensBackdropStyle,
  ChildrensFontFamily,
  CloudExportRecord,
  User,
} from '../types';
import {
  calculateKdpInteriorPages,
  createDefaultChildrensConfig,
  getTrimSpec,
  toDataUri,
} from './kidsPresets';
import {
  getPicturePageTextPlacement,
  getReadableStoryColor,
  getStoryFontSize,
  getStoryTextBackdrop,
  STORY_PAPER,
  storyColorRgb,
} from './pictureBookTypography';
import { typographizeText } from './pdfExporter';
import { blobToBase64, CloudService, jsPdfToBase64 } from './cloud';

function sanitizeFileName(title: string, suffix = ''): string {
  const base =
    (title || 'childrens_book')
      .replace(/[^a-z0-9]/gi, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '')
      .substring(0, 40) || 'childrens_book';
  return suffix ? `${base}_${suffix}` : base;
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function mapPdfFont(fontFamily: ChildrensFontFamily): 'times' | 'helvetica' {
  if (fontFamily === 'storybook-serif') return 'times';
  return 'helvetica';
}

function loadHtmlImage(base64OrDataUrl: string): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined' || !base64OrDataUrl) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = toDataUri(base64OrDataUrl);
  });
}

/**
 * Renders an image into a target aspect-ratio rectangle using object-fit: cover
 * so full-bleed KDP artwork fills edge-to-edge with zero aspect-ratio distortion.
 */
interface BlendedCoverResult {
  dataUrl: string;
  storyTextColor?: string;
}

async function renderCoverCroppedWithEdgeBlend(
  base64OrDataUrl: string,
  targetWidthIn: number,
  targetHeightIn: number,
  blendOptions?: {
    band: 'top' | 'bottom';
    backdropStyle: ChildrensBackdropStyle;
    textColor: string;
    solidFraction: number;
  },
  format: 'image/jpeg' | 'image/png' = 'image/jpeg',
  dpi = 220
): Promise<BlendedCoverResult | null> {
  if (typeof document === 'undefined') return null;
  const img = await loadHtmlImage(base64OrDataUrl);
  if (!img) return null;

  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (!srcW || !srcH) return null;

  const targetW = Math.min(2400, Math.max(600, Math.round(targetWidthIn * dpi)));
  const targetH = Math.min(2400, Math.max(600, Math.round(targetHeightIn * dpi)));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetW, targetH);

  const srcRatio = srcW / srcH;
  const dstRatio = targetW / targetH;
  let sx = 0;
  let sy = 0;
  let sw = srcW;
  let sh = srcH;

  if (srcRatio > dstRatio) {
    sw = srcH * dstRatio;
    sx = (srcW - sw) / 2;
  } else {
    sh = srcW / dstRatio;
    sy = (srcH - sh) / 2;
  }

  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);

  let storyTextColor: string | undefined;
  if (blendOptions) {
    const isTop = blendOptions.band === 'top';
    const solidFraction = blendOptions.solidFraction;
    const bandHeight = Math.max(1, Math.round(targetH * solidFraction));
    const probe = document.createElement('canvas');
    probe.width = 24;
    probe.height = 12;
    const pctx = probe.getContext('2d');
    let dark = true;

    if (pctx) {
      pctx.drawImage(canvas, 0, isTop ? 0 : targetH - bandHeight, targetW, bandHeight, 0, 0, probe.width, probe.height);
      const pixels = pctx.getImageData(0, 0, probe.width, probe.height).data;
      let brightness = 0;
      for (let index = 0; index < pixels.length; index += 4) {
        brightness += pixels[index] * 0.299 + pixels[index + 1] * 0.587 + pixels[index + 2] * 0.114;
      }
      dark = brightness / (pixels.length / 4) < 158;
    }

    const tone = getStoryTextBackdrop(blendOptions.backdropStyle, dark, blendOptions.textColor);
    const fadeEnd = Math.min(1, solidFraction + tone.feather);
    const gradientHeight = targetH * fadeEnd;
    const edge = isTop ? 0 : targetH;
    const gradient = ctx.createLinearGradient(0, edge, 0, edge + (isTop ? gradientHeight : -gradientHeight));
    gradient.addColorStop(0, tone.shade);
    gradient.addColorStop(solidFraction / fadeEnd, tone.shade);
    gradient.addColorStop(1, tone.clear);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, isTop ? 0 : targetH - gradientHeight, targetW, gradientHeight);
    storyTextColor = tone.text;
  }

  return {
    dataUrl:
      format === 'image/png'
        ? canvas.toDataURL('image/png')
        : canvas.toDataURL('image/jpeg', 0.93),
    storyTextColor,
  };
}

async function renderCoverCroppedDataUrl(
  base64OrDataUrl: string,
  targetWidthIn: number,
  targetHeightIn: number,
  format: 'image/jpeg' | 'image/png' = 'image/jpeg',
  dpi = 220
): Promise<string | null> {
  const res = await renderCoverCroppedWithEdgeBlend(
    base64OrDataUrl,
    targetWidthIn,
    targetHeightIn,
    undefined,
    format,
    dpi
  );
  return res ? res.dataUrl : null;
}

async function renderContainImageForPdf(
  base64OrDataUrl: string
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  if (typeof document === 'undefined') return null;
  const img = await loadHtmlImage(base64OrDataUrl);
  if (!img) return null;

  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  if (!w || !h) return null;

  const maxDim = 1800;
  const scale = Math.min(1, maxDim / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  return {
    dataUrl: canvas.toDataURL('image/jpeg', 0.92),
    width: canvas.width,
    height: canvas.height,
  };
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

/**
 * Computes mirrored safe margins (in inches) for a given 1-based printed page.
 * Odd pages (recto / right-hand) have gutter on the LEFT.
 * Even pages (verso / left-hand) have gutter on the RIGHT.
 * Keeps all text strictly inside >= 0.5" safe margin (exceeding KDP's 0.375" minimum).
 */
function getMirroredSafeBox(
  pageNumber: number,
  pageW: number,
  pageH: number,
  includeBleed: boolean
) {
  const bleedExtra = includeBleed ? 0.125 : 0;
  const gutterMargin = 0.625; // Exceeds KDP's 0.375"-0.5" gutter minimum
  const outerMargin = 0.5 + bleedExtra; // >= 0.625" from outer trim+bleed edge
  const topMargin = 0.5 + bleedExtra;
  const bottomMargin = 0.5 + bleedExtra;

  const isOddRecto = pageNumber % 2 === 1;
  const left = isOddRecto ? gutterMargin : outerMargin;
  const right = isOddRecto ? outerMargin : gutterMargin;

  return {
    x: left,
    y: topMargin,
    w: pageW - left - right,
    h: pageH - topMargin - bottomMargin,
    centerX: left + (pageW - left - right) / 2,
  };
}

export interface KidsPdfPageInfo {
  label: string;
  storyPageId?: string;
  storyText?: string;
}

export async function buildKidsKdpPdfDocument(
  project: BookProject,
  options?: { autoPadTo24?: boolean; onPage?: (page: KidsPdfPageInfo) => void; signal?: AbortSignal }
): Promise<jsPDF> {
  const config = createDefaultChildrensConfig(project.childrensConfig);
  const trim = getTrimSpec(config.trimSize);
  const pageW = config.includeBleed ? trim.bleedWidthIn : trim.widthIn;
  const pageH = config.includeBleed ? trim.bleedHeightIn : trim.heightIn;
  const orientation = pageW > pageH ? 'landscape' : 'portrait';

  const doc = new jsPDF({
    unit: 'in',
    format: [pageW, pageH],
    orientation,
    compress: true,
  });

  const safeTitle = typographizeText(project.outline?.title || project.title || 'Untitled Storybook');
  const safeAuthor = typographizeText((project.authorName || '').trim());
  const safeSynopsis = typographizeText(project.outline?.description || '');
  const safeDedication = typographizeText((config.dedication || '').trim());
  const pdfFont = mapPdfFont(config.typography.fontFamily);
  const bodyFontPt = getStoryFontSize(config.typography.fontSize);
  const paperTextColor = getReadableStoryColor(config.typography.textColor);
  const lineHeight = (bodyFontPt / 72) * 1.36;
  const textPadding = 0.16;
  const pages = project.picturePages || [];

  doc.setProperties({
    title: safeTitle,
    author: safeAuthor || undefined,
    subject: safeSynopsis.slice(0, 200) || undefined,
    creator: 'Lore Children’s Illustrated Book Studio',
  });

  let printedPageCount = 0;
  let pageInfo: KidsPdfPageInfo;
  const addNextPage = (label: string, storyPageId?: string) => {
    options?.signal?.throwIfAborted();
    pageInfo = { label, storyPageId };
    options?.onPage?.(pageInfo);
    if (printedPageCount > 0) {
      doc.addPage([pageW, pageH], orientation);
    }
    printedPageCount += 1;
    return getMirroredSafeBox(printedPageCount, pageW, pageH, config.includeBleed);
  };

  // --- PAGE 1 (Recto): Title Page ---
  {
    const safe = addNextPage('Title page');
    doc.setFillColor(255, 253, 248);
    doc.rect(0, 0, pageW, pageH, 'F');

    // Gentle storybook border inside safe margin
    doc.setDrawColor(226, 218, 202);
    doc.setLineWidth(0.015);
    doc.roundedRect(safe.x + 0.12, safe.y + 0.12, safe.w - 0.24, safe.h - 0.24, 0.2, 0.2, 'S');

    let cursorY = safe.y + safe.h * 0.34;
    doc.setFont(pdfFont, 'bold');
    const titlePt = safeTitle.length > 34 ? 26 : 32;
    doc.setFontSize(titlePt);
    doc.setTextColor(23, 37, 84);
    const titleLines: string[] = doc.splitTextToSize(safeTitle, safe.w - 0.8);
    const titleLH = (titlePt / 72) * 1.32;
    for (const line of titleLines) {
      doc.text(line, safe.centerX, cursorY, { align: 'center' });
      cursorY += titleLH;
    }

    // Small decorative rule
    cursorY += 0.18;
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.018);
    doc.line(safe.centerX - 0.7, cursorY, safe.centerX + 0.7, cursorY);
    cursorY += 0.35;

    if (safeAuthor) {
      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(14);
      doc.setTextColor(71, 85, 105);
      doc.text(`Written by ${safeAuthor}`, safe.centerX, cursorY, { align: 'center' });
      cursorY += 0.4;
    }

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `AGES ${config.ageGroup}  •  ILLUSTRATED EDITION`,
      safe.centerX,
      safe.y + safe.h - 0.45,
      { align: 'center' }
    );
  }

  // --- PAGE 2 (Verso): Copyright & Dedication Page ---
  {
    const safe = addNextPage('Copyright & dedication');
    doc.setFillColor(255, 253, 248);
    doc.rect(0, 0, pageW, pageH, 'F');

    if (safeDedication) {
      doc.setFont(pdfFont, 'italic');
      doc.setFontSize(14);
      doc.setTextColor(51, 65, 85);
      const dedLines: string[] = doc.splitTextToSize(safeDedication, safe.w - 1.2);
      const dedLH = (14 / 72) * 1.45;
      let dy = safe.y + safe.h * 0.36;
      for (const line of dedLines) {
        doc.text(line, safe.centerX, dy, { align: 'center' });
        dy += dedLH;
      }
    }

    const year = new Date().getFullYear();
    const copyrightY = safe.y + safe.h - 1.15;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    const copyrightLines = [
      `${safeTitle}`,
      safeAuthor ? `Copyright © ${year} ${safeAuthor}. All rights reserved.` : `Copyright © ${year}. All rights reserved.`,
      'No part of this book may be reproduced without written permission.',
      'Designed & Typeset with Lore Studio',
    ];
    let cy = copyrightY;
    for (const line of copyrightLines) {
      doc.text(line, safe.centerX, cy, { align: 'center' });
      cy += 0.2;
    }
  }

  // --- STORY PAGES ---
  type SafeBox = ReturnType<typeof addNextPage>;

  const paintStoryPaper = () => {
    doc.setFillColor(...storyColorRgb(STORY_PAPER));
    doc.rect(0, 0, pageW, pageH, 'F');
  };

  const wrapStoryText = (text: string, width: number): string[] => {
    const clean = typographizeText(text || '').trim();
    if (!clean) return [];
    doc.setFont(pdfFont, 'normal');
    doc.setFontSize(bodyFontPt);
    return clean.split(/\r?\n/).flatMap((paragraph) =>
      paragraph.trim() ? doc.splitTextToSize(paragraph.trim(), width - textPadding * 2) as string[] : ['']
    );
  };

  const drawStoryLines = (lines: string[], box: SafeBox, color: string, align: 'center' | 'top' = 'center') => {
    const fit = Math.max(0, Math.floor((box.h - textPadding * 2 + 0.0001) / lineHeight));
    const visible = lines.slice(0, fit);
    if (options?.onPage) pageInfo.storyText = visible.join('\n').trim();
    const top = box.y + (align === 'top' ? textPadding : (box.h - visible.length * lineHeight) / 2);
    doc.setFont(pdfFont, 'normal');
    doc.setFontSize(bodyFontPt);
    doc.setTextColor(...storyColorRgb(color));
    visible.forEach((line, index) => {
      if (line) doc.text(line, box.centerX, top + lineHeight * (index + 0.78), { align: 'center' });
    });
    return lines.slice(fit);
  };

  const drawFolio = (safe: SafeBox) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(String(printedPageCount), safe.centerX, safe.y + safe.h - 0.06, { align: 'center' });
  };

  const drawRemainingStory = (remaining: string[], storyPageId: string) => {
    while (remaining.length) {
      const safe = addNextPage('Story continued', storyPageId);
      paintStoryPaper();
      remaining = drawStoryLines(remaining, { ...safe, h: safe.h - 0.24 }, paperTextColor);
      drawFolio(safe);
    }
  };

  for (const page of pages) {
    const safe = addNextPage(`Story page ${page.pageNumber}`, page.id);
    paintStoryPaper();
    const textBox = { ...safe, x: safe.x + 0.14, w: safe.w - 0.28, h: safe.h - 0.24 };
    const lines = wrapStoryText(page.storyText, textBox.w);
    const textHeight = lines.length * lineHeight + textPadding * 2;
    const { placement } = getPicturePageTextPlacement(page, bodyFontPt, trim.widthIn / trim.heightIn);

    if (placement === 'facing') {
      const remaining = drawStoryLines(lines, textBox, paperTextColor);
      drawFolio(safe);
      drawRemainingStory(remaining, page.id);

      const artPage = addNextPage(`Illustration ${page.pageNumber}`, page.id);
      paintStoryPaper();
      const cropped = page.imageBase64 ? await renderCoverCroppedDataUrl(page.imageBase64, pageW, pageH) : null;
      if (cropped) {
        doc.addImage(cropped, 'JPEG', 0, 0, pageW, pageH, undefined, 'FAST');
      } else {
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(12);
        doc.setTextColor(100, 116, 139);
        doc.text(`[Illustration placeholder — Spread ${page.pageNumber}]`, artPage.centerX, pageH / 2, { align: 'center' });
      }
      continue;
    }

    // Give the story more space when the measured lines will not fit an edge band.
    if (placement === 'framed' || textHeight > safe.h * 0.42 || !page.imageBase64) {
      const image = page.imageBase64 ? await renderContainImageForPdf(page.imageBase64) : null;
      const artHeight = image ? Math.min(safe.h * 0.59, Math.max(safe.h * 0.24, textBox.h - textHeight - 0.25)) : 0;
      if (image) {
        const ratio = Math.min(textBox.w / image.width, artHeight / image.height);
        const drawW = image.width * ratio;
        const drawH = image.height * ratio;
        doc.addImage(image.dataUrl, 'JPEG', safe.centerX - drawW / 2, safe.y + (artHeight - drawH) / 2, drawW, drawH, undefined, 'FAST');
      }
      const offset = image ? artHeight + 0.2 : 0;
      const remaining = drawStoryLines(lines, { ...textBox, y: textBox.y + offset, h: textBox.h - offset }, paperTextColor, image ? 'top' : 'center');
      drawFolio(safe);
      drawRemainingStory(remaining, page.id);
      continue;
    }

    const textBandH = Math.max(textHeight, safe.h * 0.25);
    const bandY = placement === 'top' ? safe.y : safe.y + safe.h - textBandH;
    const solidFraction = (placement === 'top' ? bandY + textBandH : pageH - bandY) / pageH;
    const art = await renderCoverCroppedWithEdgeBlend(page.imageBase64, pageW, pageH, lines.length ? {
      band: placement,
      backdropStyle: config.typography.backdropStyle,
      textColor: config.typography.textColor,
      solidFraction,
    } : undefined);
    if (art) doc.addImage(art.dataUrl, 'JPEG', 0, 0, pageW, pageH, undefined, 'FAST');
    const remaining = drawStoryLines(lines, { ...textBox, y: bandY, h: textBandH }, art?.storyTextColor ?? paperTextColor);
    drawRemainingStory(remaining, page.id);
  }

  // --- CLOSING END PAGE ---
  {
    const safe = addNextPage('The End');
    doc.setFillColor(255, 253, 248);
    doc.rect(0, 0, pageW, pageH, 'F');

    doc.setFont(pdfFont, 'bold');
    doc.setFontSize(22);
    doc.setTextColor(23, 37, 84);
    doc.text('The End', safe.centerX, safe.y + safe.h * 0.44, { align: 'center' });

    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.015);
    doc.line(safe.centerX - 0.6, safe.y + safe.h * 0.49, safe.centerX + 0.6, safe.y + safe.h * 0.49);

    if (safeSynopsis) {
      doc.setFont(pdfFont, 'italic');
      doc.setFontSize(11);
      doc.setTextColor(100, 116, 139);
      const synLines: string[] = doc.splitTextToSize(safeSynopsis, safe.w - 1.2);
      let sy = safe.y + safe.h * 0.56;
      for (const line of synLines.slice(0, 6)) {
        doc.text(line, safe.centerX, sy, { align: 'center' });
        sy += 0.24;
      }
    }
  }

  // Ensure even page count
  if (printedPageCount % 2 === 1) {
    const safe = addNextPage('Endpaper');
    doc.setFillColor(255, 253, 248);
    doc.rect(0, 0, pageW, pageH, 'F');
    doc.setDrawColor(235, 228, 214);
    doc.setLineWidth(0.012);
    doc.roundedRect(safe.x + 0.2, safe.y + 0.2, safe.w - 0.4, safe.h - 0.4, 0.2, 0.2, 'S');
  }

  // Optional 1-click Auto-Pad to KDP 24-page minimum with charming activity/sketch endpapers
  if (options?.autoPadTo24 && printedPageCount < 24) {
    let activityIndex = 1;
    while (printedPageCount < 24) {
      const safe = addNextPage('Activity page');
      doc.setFillColor(255, 253, 248);
      doc.rect(0, 0, pageW, pageH, 'F');

      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.015);
      doc.setLineDashPattern([0.08, 0.08], 0);
      doc.roundedRect(safe.x + 0.25, safe.y + 0.65, safe.w - 0.5, safe.h - 1.2, 0.18, 0.18, 'S');
      doc.setLineDashPattern([], 0);

      doc.setFont(pdfFont, 'bold');
      doc.setFontSize(13);
      doc.setTextColor(100, 116, 139);
      const heading =
        activityIndex % 2 === 1
          ? 'Draw Your Favorite Scene!'
          : 'My Storybook Notes & Doodles';
      doc.text(heading, safe.centerX, safe.y + 0.4, { align: 'center' });
      activityIndex += 1;
    }
  }

  return doc;
}

export async function exportKidsBookToKdpPdf(
  project: BookProject,
  options?: { autoPadTo24?: boolean; user?: User }
): Promise<{
  totalPages: number;
  fileName: string;
  driveExport: CloudExportRecord | null;
}> {
  const doc = await buildKidsKdpPdfDocument(project, options);
  return downloadKidsKdpPdfDocument(project, doc, options?.user);
}

export async function downloadKidsKdpPdfDocument(project: BookProject, doc: jsPDF, user?: User) {
  const totalPages = doc.getNumberOfPages();
  const config = createDefaultChildrensConfig(project.childrensConfig);
  const bleedTag = config.includeBleed ? 'kdp_bleed' : 'kdp_nobleed';
  const tag = getKidsExportReadiness(project).isInteriorComplete ? bleedTag : `draft_${bleedTag}`;
  const fileName = `${sanitizeFileName(project.outline?.title || project.title, tag)}.pdf`;
  doc.save(fileName);

  let driveExport: CloudExportRecord | null = null;
  if (user) {
    try {
      const base64Data = await jsPdfToBase64(doc);
      driveExport = await CloudService.saveExportFile(user, {
        fileName,
        mimeType: 'application/pdf',
        base64Data,
        category: 'pdf',
        projectId: project.id,
        projectTitle: project.outline?.title || project.title,
      });
    } catch (err) {
      console.warn('Could not back up KDP PDF to Google Drive:', err);
    }
  }

  return { totalPages, fileName, driveExport };
}

export async function exportKidsCoverPng(
  project: BookProject,
  user?: User
): Promise<{ fileName: string; driveExport: CloudExportRecord | null }> {
  const coverImage = project.outline?.coverImage;
  if (!coverImage) {
    throw new Error('Please generate a front cover first.');
  }
  const config = createDefaultChildrensConfig(project.childrensConfig);
  const trim = getTrimSpec(config.trimSize);
  const targetW = config.includeBleed ? trim.bleedWidthIn : trim.widthIn;
  const targetH = config.includeBleed ? trim.bleedHeightIn : trim.heightIn;

  const dataUrl = await renderCoverCroppedDataUrl(coverImage, targetW, targetH, 'image/png', 260);
  if (!dataUrl) {
    throw new Error('Could not process front cover image.');
  }
  const bytes = dataUrlToUint8Array(dataUrl);
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'image/png' });
  const fileName = `${sanitizeFileName(project.outline?.title || project.title, 'front_cover')}.png`;
  triggerBlobDownload(blob, fileName);

  let driveExport: CloudExportRecord | null = null;
  if (user) {
    try {
      driveExport = await CloudService.saveExportFile(user, {
        fileName,
        mimeType: 'image/png',
        base64Data: dataUrl,
        category: 'cover',
        projectId: project.id,
        projectTitle: project.outline?.title || project.title,
      });
    } catch (err) {
      console.warn('Could not back up Front Cover PNG to Google Drive:', err);
    }
  }

  return { fileName, driveExport };
}

export async function buildKidsCoverPdfDocument(project: BookProject): Promise<jsPDF> {
  const coverImage = project.outline?.coverImage;
  if (!coverImage) {
    throw new Error('Please generate a front cover first.');
  }
  const config = createDefaultChildrensConfig(project.childrensConfig);
  const trim = getTrimSpec(config.trimSize);
  const pageW = config.includeBleed ? trim.bleedWidthIn : trim.widthIn;
  const pageH = config.includeBleed ? trim.bleedHeightIn : trim.heightIn;
  const orientation = pageW > pageH ? 'landscape' : 'portrait';

  const doc = new jsPDF({
    unit: 'in',
    format: [pageW, pageH],
    orientation,
    compress: true,
  });

  const cropped = await renderCoverCroppedDataUrl(coverImage, pageW, pageH, 'image/jpeg', 260);
  if (!cropped) {
    throw new Error('Could not process front cover image.');
  }
  doc.addImage(cropped, 'JPEG', 0, 0, pageW, pageH, undefined, 'FAST');
  return doc;
}

export async function exportKidsCoverPdf(
  project: BookProject,
  user?: User
): Promise<{ fileName: string; driveExport: CloudExportRecord | null }> {
  const doc = await buildKidsCoverPdfDocument(project);
  const fileName = `${sanitizeFileName(project.outline?.title || project.title, 'front_cover')}.pdf`;
  doc.save(fileName);

  let driveExport: CloudExportRecord | null = null;
  if (user) {
    try {
      const base64Data = await jsPdfToBase64(doc);
      driveExport = await CloudService.saveExportFile(user, {
        fileName,
        mimeType: 'application/pdf',
        base64Data,
        category: 'cover',
        projectId: project.id,
        projectTitle: project.outline?.title || project.title,
      });
    } catch (err) {
      console.warn('Could not back up Front Cover PDF to Google Drive:', err);
    }
  }

  return { fileName, driveExport };
}

export async function buildKidsDocxDocument(project: BookProject): Promise<Document> {
  const config = createDefaultChildrensConfig(project.childrensConfig);
  const title = (project.outline?.title || project.title || 'Untitled Storybook').trim();
  const author = (project.authorName || '').trim();
  const synopsis = (project.outline?.description || '').trim();
  const dedication = (config.dedication || '').trim();
  const pages = project.picturePages || [];

  const children: Paragraph[] = [];

  // Title Page (HeadingLevel.TITLE, no Heading 1 so Reedsy & Word keep front matter separate)
  children.push(
    new Paragraph({
      heading: HeadingLevel.TITLE,
      alignment: AlignmentType.CENTER,
      spacing: { before: 2000, after: 280 },
      children: [
        new TextRun({
          text: title,
          bold: true,
          font: 'Georgia',
          size: 56,
          color: '172554',
        }),
      ],
    })
  );

  if (author) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 120, after: 360 },
        children: [
          new TextRun({
            text: `Written by ${author}`,
            font: 'Georgia',
            size: 28,
            color: '475569',
          }),
        ],
      })
    );
  }

  if (project.outline?.coverImage) {
    const normCover = await renderContainImageForPdf(project.outline.coverImage);
    if (normCover) {
      const ratio = Math.min(1, 360 / normCover.width, 420 / normCover.height);
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 240, after: 280 },
          children: [
            new ImageRun({
              type: 'jpg',
              data: dataUrlToUint8Array(normCover.dataUrl),
              transformation: {
                width: Math.max(1, Math.round(normCover.width * ratio)),
                height: Math.max(1, Math.round(normCover.height * ratio)),
              },
            }),
          ],
        })
      );
    }
  }

  if (synopsis) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 240, after: 240, line: 340 },
        indent: { left: convertInchesToTwip(0.5), right: convertInchesToTwip(0.5) },
        children: [
          new TextRun({
            text: synopsis,
            italics: true,
            font: 'Georgia',
            size: 22,
            color: '475569',
          }),
        ],
      })
    );
  }

  if (dedication) {
    children.push(
      new Paragraph({
        pageBreakBefore: true,
        alignment: AlignmentType.CENTER,
        spacing: { before: 2600, after: 240, line: 360 },
        children: [
          new TextRun({
            text: dedication,
            italics: true,
            font: 'Georgia',
            size: 26,
            color: '334155',
          }),
        ],
      })
    );
  }

  // Story Pages (each on a fresh page with full-color illustration + story text)
  for (const page of pages) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        pageBreakBefore: true,
        alignment: AlignmentType.CENTER,
        spacing: { before: 120, after: 240 },
        children: [
          new TextRun({
            text: `Page ${page.pageNumber}`,
            bold: true,
            font: 'Georgia',
            size: 28,
            color: '64748B',
          }),
        ],
      })
    );

    if (page.imageBase64) {
      const norm = await renderContainImageForPdf(page.imageBase64);
      if (norm) {
        const ratio = Math.min(1, 460 / norm.width, 420 / norm.height);
        children.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 80, after: 280 },
            children: [
              new ImageRun({
                type: 'jpg',
                data: dataUrlToUint8Array(norm.dataUrl),
                transformation: {
                  width: Math.max(1, Math.round(norm.width * ratio)),
                  height: Math.max(1, Math.round(norm.height * ratio)),
                },
              }),
            ],
          })
        );
      }
    }

    const storyLines = (page.storyText || '').split('\n');
    for (const line of storyLines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 80, after: 160, line: 380 },
          children: [
            new TextRun({
              text: trimmed,
              font: 'Georgia',
              size: 28, // 14pt storybook copy
              color: '1E293B',
            }),
          ],
        })
      );
    }
  }

  return new Document({
    title,
    creator: author || 'Lore',
    description: synopsis.slice(0, 250) || undefined,
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: convertInchesToTwip(0.85),
              right: convertInchesToTwip(0.85),
              bottom: convertInchesToTwip(0.85),
              left: convertInchesToTwip(0.85),
            },
          },
        },
        children,
      },
    ],
  });
}

export async function exportKidsBookToDocx(
  project: BookProject,
  user?: User
): Promise<{ fileName: string; driveExport: CloudExportRecord | null }> {
  const doc = await buildKidsDocxDocument(project);
  const blob = await Packer.toBlob(doc);
  const tag = getKidsExportReadiness(project).isInteriorComplete ? 'illustrated' : 'draft_illustrated';
  const fileName = `${sanitizeFileName(project.outline?.title || project.title, tag)}.docx`;
  triggerBlobDownload(blob, fileName);

  let driveExport: CloudExportRecord | null = null;
  if (user) {
    try {
      const base64Data = await blobToBase64(blob);
      driveExport = await CloudService.saveExportFile(user, {
        fileName,
        mimeType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        base64Data,
        category: 'docx',
        projectId: project.id,
        projectTitle: project.outline?.title || project.title,
      });
    } catch (err) {
      console.warn('Could not back up Illustrated DOCX to Google Drive:', err);
    }
  }

  return { fileName, driveExport };
}

export async function exportKidsBookToGoogleDocs(
  user: User,
  project: BookProject
): Promise<{ url: string; exportRecord: CloudExportRecord | null }> {
  const bookTitle = project.outline?.title || project.title || 'Untitled Storybook';
  const title = getKidsExportReadiness(project).missingStoryText > 0
    ? `${bookTitle} (Draft)`
    : bookTitle;
  const description = project.outline?.description || '';
  const pages = project.picturePages || [];

  const chaptersPayload = pages.map((p) => ({
    chapterNumber: p.pageNumber,
    title: `Page ${p.pageNumber}`,
    content: `${p.storyText}\n\n[Illustration Brief: ${p.illustrationPrompt}]`,
  }));

  return CloudService.exportToDocWithRecord(
    user,
    title,
    description,
    chaptersPayload,
    project.authorName,
    project.id
  );
}

export function getKdpReadinessSummary(project: BookProject) {
  return calculateKdpInteriorPages(project.picturePages || []);
}

export function getKidsExportReadiness(project: BookProject) {
  const pages = project.picturePages ?? [];
  const missingArtwork = pages.filter((page) => !page.imageBase64).length;
  const missingStoryText = pages.filter((page) => !page.storyText?.trim()).length;

  return {
    missingArtwork,
    missingStoryText,
    hasCover: Boolean(project.outline?.coverImage),
    isInteriorComplete: pages.length > 0 && missingArtwork === 0 && missingStoryText === 0,
  };
}
