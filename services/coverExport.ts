import { jsPDF } from 'jspdf';
import type { BookProject, CloudExportRecord, User } from '../types';
import { blobToBase64, CloudService } from './cloud';
import { getBookCover, type BookCoverSide } from './covers';
import { createDefaultChildrensConfig, getTrimSpec, toDataUri } from './kidsPresets';

const COVER_BLEED = 0.125;
const MAX_PRINT_DPI = 300;
const POINTS_PER_INCH = 72;

export const BOOK_COVER_SIDES = ['front', 'back'] as const;

export function getCoverPanelSize(project: BookProject) {
  const picture = project.bookType === 'childrens';
  const config = createDefaultChildrensConfig(project.childrensConfig);
  const trim = picture ? getTrimSpec(config.trimSize) : { widthIn: 6, heightIn: 9 };
  const bleed = !picture || config.includeBleed ? COVER_BLEED : 0;
  return {
    width: trim.widthIn + 2 * bleed, height: trim.heightIn + 2 * bleed,
    trimWidth: trim.widthIn, trimHeight: trim.heightIn, bleed,
  };
}

export function describeCoverPanel(project: BookProject) {
  const { trimWidth, trimHeight, bleed } = getCoverPanelSize(project);
  return `${trimWidth} × ${trimHeight} in trim · ${bleed ? '⅛ in bleed on each edge' : 'No bleed'}`;
}

async function renderCover(project: BookProject, side: BookCoverSide, width: number, height: number) {
  const cover = getBookCover(project, side);
  if (!cover) throw new Error(`Generate the ${side} cover before downloading it.`);
  const image = new Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error(`Could not open the ${side} cover artwork. Try generating it again.`));
    image.src = toDataUri(cover);
  });

  const canvas = document.createElement('canvas');
  const scale = Math.min(MAX_PRINT_DPI, image.naturalWidth / width, image.naturalHeight / height);
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error(`Could not prepare the ${side} cover artwork.`);
  const fit = Math.max(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight);
  const drawnWidth = image.naturalWidth * fit;
  const drawnHeight = image.naturalHeight * fit;
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, (canvas.width - drawnWidth) / 2, (canvas.height - drawnHeight) / 2, drawnWidth, drawnHeight);
  return canvas;
}

export async function buildCoverPdfDocument(project: BookProject, side: BookCoverSide) {
  const { width, height, bleed } = getCoverPanelSize(project);
  const artwork = await renderCover(project, side, width, height);
  const doc = new jsPDF({
    unit: 'in', format: [width, height], orientation: width > height ? 'landscape' : 'portrait', compress: true,
  });
  // jsPDF serializes these page boxes in points regardless of the document's drawing unit.
  const pageContext = doc.getPageInfo(1).pageContext;
  pageContext.trimBox = {
    bottomLeftX: bleed * POINTS_PER_INCH, bottomLeftY: bleed * POINTS_PER_INCH,
    topRightX: (width - bleed) * POINTS_PER_INCH, topRightY: (height - bleed) * POINTS_PER_INCH,
  };
  pageContext.bleedBox = { ...pageContext.mediaBox };
  doc.setProperties({ title: `${project.outline?.title || project.title} — ${side} cover` });
  doc.addImage(artwork.toDataURL('image/jpeg', 0.96), 'JPEG', 0, 0, width, height);
  return doc;
}

export async function downloadCover(
  project: BookProject,
  side: BookCoverSide,
  format: 'pdf' | 'png',
  user?: User,
): Promise<{ fileName: string; driveExport: CloudExportRecord | null }> {
  const projectTitle = project.outline?.title || project.title;
  const stem = projectTitle.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '').slice(0, 60) || 'book';
  const fileName = `${stem}_${side}_cover.${format}`;
  const mimeType = format === 'pdf' ? 'application/pdf' : 'image/png';
  let blob: Blob;
  if (format === 'pdf') {
    const doc = await buildCoverPdfDocument(project, side);
    blob = doc.output('blob');
  } else {
    const { width, height } = getCoverPanelSize(project);
    const artwork = await renderCover(project, side, width, height);
    blob = await new Promise<Blob>((resolve, reject) => {
      artwork.toBlob((data) => data ? resolve(data) : reject(new Error(`Could not encode the ${side} cover PNG.`)), mimeType);
    });
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  let driveExport: CloudExportRecord | null = null;
  if (user) {
    try {
      driveExport = await CloudService.saveExportFile(user, {
        fileName, mimeType, base64Data: await blobToBase64(blob), category: 'cover',
        projectId: project.id, projectTitle,
      });
    } catch (error) {
      console.warn(`Could not back up ${side} cover to Google Drive:`, error);
    }
  }
  return { fileName, driveExport };
}
