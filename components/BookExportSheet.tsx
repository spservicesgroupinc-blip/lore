import { useRef, useState } from 'react';
import { Download, FileDown, FileText, Film, Image as ImageIcon, Loader2 } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { BookProject, CloudExportRecord, User } from '../types';
import { CloudService, getUserDefaultAuthorName, isSafeDriveUrl } from '../services/cloud';
import { BOOK_COVER_SIDES, describeCoverPanel, downloadCover } from '../services/coverExport';
import { getBookCover } from '../services/covers';
import { exportBookToDocx } from '../services/docxExporter';
import { exportBookToPdf } from '../services/pdfExporter';
import {
  exportKidsBookToDocx, exportKidsBookToGoogleDocs, exportKidsBookToKdpPdf,
  getKdpReadinessSummary, getKidsExportReadiness,
} from '../services/kidsExport';
import { getManuscriptExportOutline, getManuscriptReadiness } from '../services/manuscript';
import { LibraryAction, LibraryDialog } from './LibraryChrome';

type DownloadResult = { driveExport: CloudExportRecord | null };
export type DownloadProof = () => Promise<DownloadResult>;

interface Format {
  id: string;
  label: string;
  icon: LucideIcon;
  description?: string;
  disabled?: boolean;
  download: () => Promise<DownloadResult>;
}

function pictureBookFormats(project: BookProject, user?: User, downloadProof?: DownloadProof) {
  const pages = project.picturePages ?? [];
  const { isInteriorComplete, missingArtwork, missingStoryText } = getKidsExportReadiness(project);
  const { needsPadding, rawTotalPages } = getKdpReadinessSummary(project);
  const disabled = !pages.length;
  const formats: Format[] = [{
    id: 'pdf', label: isInteriorComplete ? 'Download PDF' : 'Download draft PDF',
    icon: Download, disabled, description: `${rawTotalPages} interior pages at your selected print size`,
    download: downloadProof ?? (() => exportKidsBookToKdpPdf(project, { user })),
  }];
  if (!disabled && needsPadding) {
    formats.push({
      id: 'padded', label: isInteriorComplete ? 'Paperback PDF (24 pages)' : 'Draft paperback PDF (24 pages)', icon: FileDown,
      description: 'Adds endpapers to meet the KDP paperback page minimum',
      download: () => exportKidsBookToKdpPdf(project, { user, autoPadTo24: true }),
    });
  }
  formats.push({
    id: 'docx', label: isInteriorComplete ? 'Download DOCX' : 'Download draft DOCX', icon: FileDown,
    disabled, description: 'Story text and available artwork', download: () => exportKidsBookToDocx(project, user),
  });
  return {
    formats, canExport: !disabled, ready: isInteriorComplete,
    problems: [
      disabled ? 'Add story pages to download the interior.' : '',
      missingArtwork ? `Pages missing artwork: ${missingArtwork}.` : '',
      missingStoryText ? `Pages missing story text: ${missingStoryText}.` : '',
    ].filter(Boolean),
  };
}

function manuscriptFormats(project: BookProject, authorName: string, user?: User) {
  const { chapters, missingCount, ready } = getManuscriptReadiness(project);
  const outline = project.outline ? getManuscriptExportOutline(project.outline, ready) : null;
  const canExport = Boolean(outline && chapters.length);
  const options = { user, projectId: project.id };
  const formats: Format[] = [
    { id: 'pdf', label: ready ? 'Download PDF' : 'Download draft PDF', icon: Download, disabled: !canExport,
      download: () => exportBookToPdf(outline!, chapters, authorName, options) },
    { id: 'docx', label: ready ? 'Download DOCX' : 'Download draft DOCX', icon: FileDown, disabled: !canExport,
      download: () => exportBookToDocx(outline!, chapters, authorName, options) },
  ];
  return {
    formats, canExport, ready,
    problems: [
      !canExport ? 'Write a chapter to download a draft.' : '',
      missingCount && canExport ? `Unfinished chapters: ${missingCount}. Draft exports include completed chapters.` : '',
    ].filter(Boolean),
  };
}

interface Props {
  project: BookProject;
  user?: User;
  downloadProof?: DownloadProof;
  onClose: () => void;
  onVideo: () => void;
  onExportSaved: (record: CloudExportRecord) => void;
}

export function BookExportSheet({ project, user, downloadProof, onClose, onVideo, onExportSaved }: Props) {
  const [result, setResult] = useState<{ id: string; phase: 'running' | 'success' | 'error'; message: string; url?: string }>();
  const running = useRef(false);
  const picture = project.bookType === 'childrens';
  const authorName = project.authorName ?? getUserDefaultAuthorName(user);
  const { formats, canExport, ready, problems } = picture
    ? pictureBookFormats(project, user, downloadProof)
    : manuscriptFormats(project, authorName, user);
  const coverFormats: Format[] = BOOK_COVER_SIDES.flatMap((side) => {
    const label = side === 'front' ? 'Front cover' : 'Back cover';
    const disabled = !getBookCover(project, side);
    const pdf: Format = {
      id: `${side}-cover-pdf`, label: `${label} PDF`, icon: FileDown, disabled,
      description: disabled ? `Generate the ${side} cover to download it` : describeCoverPanel(project),
      download: () => downloadCover(project, side, 'pdf', user),
    };
    return picture ? [pdf, {
      id: `${side}-cover-png`, label: `${label} PNG`, icon: ImageIcon, disabled,
      download: () => downloadCover(project, side, 'png', user),
    }] : [pdf];
  });

  const run = async (id: string, download?: Format['download']) => {
    if (running.current) return;
    running.current = true;
    setResult({ id, phase: 'running', message: 'Preparing file…' });
    try {
      if (download) {
        const { driveExport } = await download();
        if (driveExport) onExportSaved(driveExport);
        setResult({ id, phase: 'success', message: driveExport ? 'Downloaded and backed up to Drive.' : 'Downloaded.' });
      } else if (user) {
        const { chapters } = getManuscriptReadiness(project);
        const outline = project.outline && getManuscriptExportOutline(project.outline, ready);
        const { url, exportRecord } = picture
          ? await exportKidsBookToGoogleDocs(user, project)
          : await CloudService.exportToDocWithRecord(user, outline!.title, outline!.description, chapters, authorName, project.id);
        if (exportRecord) onExportSaved(exportRecord);
        setResult({ id, phase: 'success', message: 'Saved to Google Drive.', url: isSafeDriveUrl(url) ? url : undefined });
      }
    } catch (error) {
      setResult({ id, phase: 'error', message: error instanceof Error ? error.message : 'Export failed. Try again.' });
    } finally {
      running.current = false;
    }
  };

  const feedback = (id: string) => result?.id === id && (
    <div className="mobile-export-feedback">
      <p role={result.phase === 'error' ? 'alert' : 'status'}>{result.message}</p>
      {result.url && <a className="library-secondary" href={result.url} target="_blank" rel="noopener noreferrer">Open Google Doc</a>}
    </div>
  );
  const busy = result?.phase === 'running';
  const renderFormat = ({ id, label, icon: Icon, description, disabled, download }: Format) => (
    <div key={id}>
      <LibraryAction icon={busy && result?.id === id ? <Loader2 size={18} className="animate-spin" /> : <Icon size={18} />}
        description={description} disabled={disabled || busy} onClick={() => void run(id, download)}>
        {result?.id === id && result.phase === 'error' ? `Retry ${label.toLowerCase()}` : label}
      </LibraryAction>
      {feedback(id)}
    </div>
  );

  return (
    <LibraryDialog title="Export book" onClose={onClose}>
      <div className="mobile-export-readiness">
        <strong>{ready ? (picture ? 'Interior ready' : 'Manuscript ready') : 'Draft'}</strong>
        {!!problems.length && <ul>{problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>}
      </div>
      <div className="library-action-list">
        {formats.map(renderFormat)}
        <section className="library-action-list" aria-labelledby="cover-export-heading">
          <h3 id="cover-export-heading" className="text-sm font-semibold">Cover panels</h3>
          <p className="text-sm text-slate-600">Download each side separately. KDP paperback covers need a single wraparound PDF with the spine.</p>
          {coverFormats.map(renderFormat)}
        </section>
        <div>
          <LibraryAction icon={<FileText size={18} />} disabled={!user || !canExport || busy} onClick={() => void run('docs')}>
            {ready ? 'Export to Google Docs' : 'Export draft to Google Docs'}
          </LibraryAction>
          {feedback('docs')}
        </div>
        <LibraryAction icon={<Film size={18} />} description={picture ? 'Choose scenes, narration, and video format' : 'Create a short social ad from your manuscript'} disabled={!canExport || busy} onClick={onVideo}>
          {picture ? 'Export video' : 'Sales reel'}
        </LibraryAction>
      </div>
    </LibraryDialog>
  );
}
