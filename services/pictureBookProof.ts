import {
  getDocument, GlobalWorkerOptions, PDFWorker,
  type PDFDocumentLoadingTask, type PDFDocumentProxy,
} from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import type { BookProject } from '../types';
import { buildCoverPdfDocument } from './coverExport';
import { buildKidsKdpPdfDocument, type KidsPdfPageInfo } from './kidsExport';

GlobalWorkerOptions.workerSrc = workerUrl;

const fontUrls = import.meta.glob<string>(
  '/node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}',
  { eager: true, import: 'default', query: '?url' },
);

class ProofBinaryDataFactory {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const url = fontUrls[`/node_modules/pdfjs-dist/standard_fonts/${filename}`];
    if (!url) throw new Error(`Print preview font unavailable: ${filename}`);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not load preview font: ${filename}`);
    return new Uint8Array(await response.arrayBuffer());
  }
}

export interface PictureBookProofPage extends KidsPdfPageInfo {
  document: PDFDocumentProxy;
  pageNumber: number;
}

export async function preparePictureBookProof(project: BookProject, signal: AbortSignal) {
  signal.throwIfAborted();

  const pageInfo: KidsPdfPageInfo[] = [];
  const [interior, frontCover, backCover] = await Promise.all([
    buildKidsKdpPdfDocument(project, { onPage: (page) => pageInfo.push(page), signal }),
    project.outline?.coverImage ? buildCoverPdfDocument(project, 'front') : undefined,
    project.outline?.backCoverImage ? buildCoverPdfDocument(project, 'back') : undefined,
  ]);
  signal.throwIfAborted();

  const worker = new PDFWorker();
  const tasks: PDFDocumentLoadingTask[] = [];
  const dispose = () => {
    void Promise.allSettled(tasks.map((task) => task.destroy())).finally(() => worker.destroy());
  };
  signal.addEventListener('abort', dispose, { once: true });

  const load = (data: ArrayBuffer) => {
    const task = getDocument({
      data: new Uint8Array(data),
      worker,
      BinaryDataFactory: ProofBinaryDataFactory,
      standardFontDataUrl: '/standard_fonts/',
      useSystemFonts: false,
      useWorkerFetch: false,
      useWasm: false,
      stopAtErrors: true,
    });
    tasks.push(task);
    return task.promise;
  };

  try {
    const [interiorDocument, frontDocument, backDocument] = await Promise.all([
      load(interior.output('arraybuffer')),
      frontCover ? load(frontCover.output('arraybuffer')) : undefined,
      backCover ? load(backCover.output('arraybuffer')) : undefined,
    ]);
    signal.throwIfAborted();

    const pages = pageInfo.map((page, index): PictureBookProofPage => ({
      ...page, document: interiorDocument, pageNumber: index + 1,
    }));
    if (frontDocument) pages.unshift({ label: 'Front cover', document: frontDocument, pageNumber: 1 });
    if (backDocument) pages.push({ label: 'Back cover', document: backDocument, pageNumber: 1 });
    return { interior, pages };
  } catch (error) {
    if (!signal.aborted) {
      signal.removeEventListener('abort', dispose);
      dispose();
    }
    throw error;
  }
}
