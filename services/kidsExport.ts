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

function hexToRgb(hex: string): [number, number, number] {
  const clean = (hex || '#1e293b').replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return [r, g, b];
  } else if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return [r, g, b];
  }
  return [30, 41, 59];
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
  isDarkEdge: boolean;
}

async function renderCoverCroppedWithEdgeBlend(
  base64OrDataUrl: string,
  targetWidthIn: number,
  targetHeightIn: number,
  blendOptions?: {
    band: 'top' | 'bottom';
    backdropStyle: ChildrensBackdropStyle;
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

  let isDarkEdge = true;
  if (blendOptions) {
    const bandStartY =
      blendOptions.band === 'top' ? 0 : Math.floor(targetH * 0.68);
    const bandH =
      blendOptions.band === 'top'
        ? Math.ceil(targetH * 0.32)
        : targetH - bandStartY;

    const probe = document.createElement('canvas');
    probe.width = 32;
    probe.height = 12;
    const pctx = probe.getContext('2d');
    let avgR = 20;
    let avgG = 28;
    let avgB = 42;
    if (pctx) {
      pctx.drawImage(canvas, 0, bandStartY, targetW, bandH, 0, 0, 32, 12);
      const px = pctx.getImageData(0, 0, 32, 12).data;
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      const n = px.length / 4;
      for (let i = 0; i < px.length; i += 4) {
        rSum += px[i];
        gSum += px[i + 1];
        bSum += px[i + 2];
      }
      if (n > 0) {
        avgR = rSum / n;
        avgG = gSum / n;
        avgB = bSum / n;
      }
    }

    const lum = (0.299 * avgR + 0.587 * avgG + 0.114 * avgB) / 255;
    isDarkEdge = lum < 0.62;

    const effectiveStyle =
      blendOptions.backdropStyle === 'frosted-light'
        ? 'blended'
        : blendOptions.backdropStyle;

    if (effectiveStyle !== 'none') {
      const gradHeight = Math.round(targetH * 0.4);
      const grad =
        blendOptions.band === 'top'
          ? ctx.createLinearGradient(0, 0, 0, gradHeight)
          : ctx.createLinearGradient(0, targetH, 0, targetH - gradHeight);

      let gr = Math.round(avgR * 0.52);
      let gg = Math.round(avgG * 0.52);
      let gb = Math.round(avgB * 0.52);
      let peakAlpha = 0.7;
      let midAlpha = 0.36;

      if (effectiveStyle === 'dark-scrim') {
        gr = 10;
        gg = 15;
        gb = 28;
        peakAlpha = 0.74;
        midAlpha = 0.38;
        isDarkEdge = true;
      } else if (effectiveStyle === 'cream-card') {
        gr = 255;
        gg = 251;
        gb = 240;
        peakAlpha = 0.84;
        midAlpha = 0.46;
        isDarkEdge = false;
      } else if (!isDarkEdge) {
        gr = Math.round(avgR + (255 - avgR) * 0.48);
        gg = Math.round(avgG + (255 - avgG) * 0.48);
        gb = Math.round(avgB + (255 - avgB) * 0.48);
        peakAlpha = 0.72;
        midAlpha = 0.38;
      }

      grad.addColorStop(0, `rgba(${gr},${gg},${gb},${peakAlpha})`);
      grad.addColorStop(0.55, `rgba(${gr},${gg},${gb},${midAlpha})`);
      grad.addColorStop(1, `rgba(${gr},${gg},${gb},0)`);

      ctx.fillStyle = grad;
      if (blendOptions.band === 'top') {
        ctx.fillRect(0, 0, targetW, gradHeight);
      } else {
        ctx.fillRect(0, targetH - gradHeight, targetW, gradHeight);
      }
    }
  }

  return {
    dataUrl:
      format === 'image/png'
        ? canvas.toDataURL('image/png')
        : canvas.toDataURL('image/jpeg', 0.93),
    isDarkEdge,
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

function drawBackdropCard(
  _doc: jsPDF,
  _backdropStyle: ChildrensBackdropStyle,
  _x: number,
  _y: number,
  _w: number,
  _h: number
) {
  // Full-bleed edge blending is composited seamlessly into the artwork gradient
  // (no opaque rectangular boxes covering the illustration).
}

export async function buildKidsKdpPdfDocument(
  project: BookProject,
  options?: { autoPadTo24?: boolean }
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
  const bodyFontPt = Math.max(12, Math.min(26, config.typography.fontSize || 18));
  const [textR, textG, textB] = hexToRgb(config.typography.textColor);
  const pages = project.picturePages || [];

  doc.setProperties({
    title: safeTitle,
    author: safeAuthor || undefined,
    subject: safeSynopsis.slice(0, 200) || undefined,
    creator: 'Lore Children’s Illustrated Book Studio',
  });

  let printedPageCount = 0;
  const addNextPage = () => {
    if (printedPageCount > 0) {
      doc.addPage([pageW, pageH], orientation);
    }
    printedPageCount += 1;
    return getMirroredSafeBox(printedPageCount, pageW, pageH, config.includeBleed);
  };

  // --- PAGE 1 (Recto): Title Page ---
  {
    const safe = addNextPage();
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
    const safe = addNextPage();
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
  const drawStoryTextBlock = (
    text: string,
    boxX: number,
    boxY: number,
    boxW: number,
    boxH: number,
    backdrop: ChildrensBackdropStyle,
    useLightTextOverride: boolean
  ) => {
    const cleanText = typographizeText(text || '');
    if (!cleanText.trim()) return;

    const padX = backdrop === 'none' ? 0.08 : 0.28;
    const padY = backdrop === 'none' ? 0.06 : 0.22;
    const maxTextW = Math.max(1.5, boxW - padX * 2);

    // Auto-scale font gently if text is long so it never overflows the safe box
    let pt = bodyFontPt;
    let lines: string[] = [];
    let lineH = (pt / 72) * 1.4;

    while (pt >= 11) {
      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(pt);
      lineH = (pt / 72) * 1.42;
      lines = [];
      for (const para of cleanText.split('\n')) {
        const trimmed = para.trim();
        if (!trimmed) {
          lines.push('');
        } else {
          const wrapped: string[] = doc.splitTextToSize(trimmed, maxTextW);
          lines.push(...wrapped);
        }
      }
      if (lines.length * lineH + padY * 2 <= boxH) break;
      pt -= 1;
    }

    const textBlockH = lines.length * lineH;
    const cardH = Math.min(boxH, textBlockH + padY * 2);
    const cardY = boxY + (boxH - cardH) / 2;

    drawBackdropCard(doc, backdrop, boxX, cardY, boxW, cardH);

    doc.setFont(pdfFont, 'normal');
    doc.setFontSize(pt);

    const gState = (doc as any).GState;
    let cursorY = cardY + padY + (pt / 72) * 0.85;
    for (const line of lines) {
      if (line) {
        // Subtle soft shadow pass so blended text stays crisp over illustrated art
        if (gState) {
          doc.saveGraphicsState();
          doc.setGState(new gState({ opacity: 0.35 }));
        }
        if (useLightTextOverride) {
          doc.setTextColor(8, 12, 24);
        } else {
          doc.setTextColor(255, 253, 248);
        }
        doc.text(line, boxX + boxW / 2 + 0.012, cursorY + 0.014, { align: 'center' });
        if (gState) doc.restoreGraphicsState();

        if (useLightTextOverride) {
          doc.setTextColor(255, 253, 248);
        } else {
          doc.setTextColor(textR, textG, textB);
        }
        doc.text(line, boxX + boxW / 2, cursorY, { align: 'center' });
      }
      cursorY += lineH;
    }
  };

  for (const page of pages) {
    const useLightText = config.typography.backdropStyle === 'dark-scrim';

    if (page.layout === 'facing-text-left-art-right') {
      // 1) Left-hand story text page (single sequential page)
      const safeText = addNextPage();
      doc.setFillColor(255, 253, 247);
      doc.rect(0, 0, pageW, pageH, 'F');

      drawStoryTextBlock(
        page.storyText,
        safeText.x + 0.2,
        safeText.y + 0.4,
        safeText.w - 0.4,
        safeText.h - 0.9,
        'none',
        false
      );

      // Subtle folio
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(148, 163, 184);
      doc.text(String(printedPageCount), safeText.centerX, safeText.y + safeText.h - 0.1, {
        align: 'center',
      });

      // 2) Right-hand full-bleed illustration page (single sequential page)
      const safeArt = addNextPage();
      doc.setFillColor(248, 250, 252);
      doc.rect(0, 0, pageW, pageH, 'F');

      if (page.imageBase64) {
        const cropped = await renderCoverCroppedDataUrl(page.imageBase64, pageW, pageH);
        if (cropped) {
          doc.addImage(cropped, 'JPEG', 0, 0, pageW, pageH, undefined, 'FAST');
        }
      } else {
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(11);
        doc.setTextColor(148, 163, 184);
        doc.text(
          `[Illustration placeholder — Spread ${page.pageNumber}]`,
          safeArt.centerX,
          pageH / 2,
          { align: 'center' }
        );
      }
    } else if (page.layout === 'framed-vignette') {
      const safe = addNextPage();
      doc.setFillColor(255, 253, 247);
      doc.rect(0, 0, pageW, pageH, 'F');

      const artBoxH = safe.h * 0.56;
      if (page.imageBase64) {
        const norm = await renderContainImageForPdf(page.imageBase64);
        if (norm) {
          const maxW = safe.w - 0.3;
          const maxH = artBoxH - 0.2;
          const ratio = Math.min(maxW / norm.width, maxH / norm.height);
          const drawW = norm.width * ratio;
          const drawH = norm.height * ratio;
          const drawX = safe.centerX - drawW / 2;
          const drawY = safe.y + (artBoxH - drawH) / 2;
          doc.addImage(norm.dataUrl, 'JPEG', drawX, drawY, drawW, drawH, undefined, 'FAST');
          doc.setDrawColor(226, 218, 202);
          doc.setLineWidth(0.015);
          doc.rect(drawX, drawY, drawW, drawH);
        }
      }

      drawStoryTextBlock(
        page.storyText,
        safe.x + 0.15,
        safe.y + artBoxH + 0.12,
        safe.w - 0.3,
        safe.h - artBoxH - 0.35,
        'none',
        false
      );

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(148, 163, 184);
      doc.text(String(printedPageCount), safe.centerX, safe.y + safe.h - 0.06, {
        align: 'center',
      });
    } else {
      // full-bleed-text-bottom or full-bleed-text-top (seamlessly blended with artwork edge)
      const safe = addNextPage();
      doc.setFillColor(248, 250, 252);
      doc.rect(0, 0, pageW, pageH, 'F');

      const band: 'top' | 'bottom' =
        page.layout === 'full-bleed-text-top' ? 'top' : 'bottom';
      const effectiveStyle =
        config.typography.backdropStyle === 'frosted-light'
          ? 'blended'
          : config.typography.backdropStyle;

      let pageUsesLightText = effectiveStyle === 'dark-scrim';

      if (page.imageBase64) {
        const blended = await renderCoverCroppedWithEdgeBlend(
          page.imageBase64,
          pageW,
          pageH,
          { band, backdropStyle: effectiveStyle }
        );
        if (blended) {
          doc.addImage(blended.dataUrl, 'JPEG', 0, 0, pageW, pageH, undefined, 'FAST');
          pageUsesLightText =
            effectiveStyle === 'dark-scrim' ||
            ((effectiveStyle === 'blended' || effectiveStyle === 'none') &&
              blended.isDarkEdge);
        }
      }

      const textBandH = Math.min(safe.h * 0.28, 2.2);
      const bandY =
        band === 'top'
          ? safe.y + 0.02
          : safe.y + safe.h - textBandH - 0.02;

      drawStoryTextBlock(
        page.storyText,
        safe.x,
        bandY,
        safe.w,
        textBandH,
        'none',
        pageUsesLightText
      );
    }
  }

  // --- CLOSING END PAGE ---
  {
    const safe = addNextPage();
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
    const safe = addNextPage();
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
      const safe = addNextPage();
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
  const totalPages = doc.getNumberOfPages();
  const config = createDefaultChildrensConfig(project.childrensConfig);
  const bleedTag = config.includeBleed ? 'kdp_bleed' : 'kdp_nobleed';
  const tag = getKidsExportReadiness(project).isInteriorComplete ? bleedTag : `draft_${bleedTag}`;
  const fileName = `${sanitizeFileName(project.outline?.title || project.title, tag)}.pdf`;
  doc.save(fileName);

  let driveExport: CloudExportRecord | null = null;
  if (options?.user) {
    try {
      const base64Data = await jsPdfToBase64(doc);
      driveExport = await CloudService.saveExportFile(options.user, {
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

export async function exportKidsCoverPdf(
  project: BookProject,
  user?: User
): Promise<{ fileName: string; driveExport: CloudExportRecord | null }> {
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
