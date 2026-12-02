import { useRef, useState } from 'react';
import { Download, FileDown, FileText, Film, Image as ImageIcon, Loader2 } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { BookProject, CloudExportRecord, User } from '../types';
import { CloudService, isSafeDriveUrl } from '../services/cloud';
import { exportBookToDocx } from '../services/docxExporter';
import { exportBookToPdf } from '../services/pdfExporter';
import {
  exportKidsBookToDocx, exportKidsBookToGoogleDocs, exportKidsBookToKdpPdf,
  exportKidsCoverPdf, exportKidsCoverPng, getKdpReadinessSummary, getKidsExportReadiness,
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
  const { hasCover, isInteriorComplete, missingArtwork, missingStoryText } = getKidsExportReadiness(project);
  const { needsPadding, rawTotalPages } = getKdpReadinessSummary(project);
  const draft = isInteriorComplete ? '' : 'Draft ';
  const disabled = !pages.length;
  const formats: Format[] = [{
    id: 'pdf', label: isInteriorComplete ? 'Download PDF' : 'Download draft PDF',
    icon: Download, disabled, description: `${rawTotalPages} interior pages at your selected print size`,
    download: downloadProof ?? (() => exportKidsBookToKdpPdf(project, { user })),
  }];
  if (!disabled && needsPadding) {
    formats.push({
      id: 'padded', label: `${draft}paperback PDF (24 pages)`.replace(/^paperback/, 'Paperback'), icon: FileDown,
      description: 'Adds endpapers to meet the KDP paperback page minimum',
      download: () => exportKidsBookToKdpPdf(project, { user, autoPadTo24: true }),
    });
  }
  formats.push({
    id: 'docx', label: isInteriorComplete ? 'Download DOCX' : 'Download draft DOCX', icon: FileDown,
    disabled, description: 'Story text and available artwork', download: () => exportKidsBookToDocx(project, user),
  }, {
    id: 'cover-png', label: 'Front cover PNG', icon: ImageIcon, disabled: !hasCover,
    download: () => exportKidsCoverPng(project, user),
  }, {
    id: 'cover-pdf', label: 'Front cover PDF', icon: FileDown, disabled: !hasCover,
    download: () => exportKidsCoverPdf(project, user),
  });
  return {
    formats, canExport: !disabled, ready: isInteriorComplete,
    problems: [
      disabled ? 'Add story pages to download the interior.' : '',
      missingArtwork ? `Pages missing artwork: ${missingArtwork}.` : '',
      missingStoryText ? `Pages missing story text: ${missingStoryText}.` : '',
      hasCover ? '' : 'Add a front cover to download cover files.',
    ].filter(Boolean),
  };
}

function manuscriptFormats(project: BookProject, user?: User) {
  const { chapters, missingCount, ready } = getManuscriptReadiness(project);
  const outline = project.outline ? getManuscriptExportOutline(project.outline, ready) : null;
  const canExport = Boolean(outline && chapters.length);
  const options = { user, projectId: project.id };
  const formats: Format[] = [
    { id: 'pdf', label: ready ? 'Download PDF' : 'Download draft PDF', icon: Download, disabled: !canExport,
      download: () => exportBookToPdf(outline!, chapters, project.authorName ?? '', options) },
    { id: 'docx', label: ready ? 'Download DOCX' : 'Download draft DOCX', icon: FileDown, disabled: !canExport,
      download: () => exportBookToDocx(outline!, chapters, project.authorName ?? '', options) },
  ];
  return {
    formats, canExport, ready,
    problems: [
      !canExport ? 'Write a chapter to download a draft.' : '',
      missingCount && canExport ? `Unfinished chapters: ${missingCount}. Draft exports include completed chapters.` : '',
      project.outline?.coverImage ? '' : 'No cover artwork is attached.',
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
  const { formats, canExport, ready, problems } = picture
    ? pictureBookFormats(project, user, downloadProof)
    : manuscriptFormats(project, user);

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
          : await CloudService.exportToDocWithRecord(user, outline!.title, outline!.description, chapters, project.authorName ?? '', project.id);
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

  return (
    <LibraryDialog title="Export book" onClose={onClose}>
      {(dismiss) => (
        <>
          <div className="mobile-export-readiness">
            <strong>{ready ? (picture ? 'Interior ready' : 'Manuscript ready') : 'Draft'}</strong>
            {!!problems.length && <ul>{problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>}
          </div>
          <div className="library-action-list">
            {formats.map(({ id, label, icon: Icon, description, disabled, download }) => (
              <div key={id}>
                <LibraryAction icon={busy && result?.id === id ? <Loader2 size={18} className="animate-spin" /> : <Icon size={18} />}
                  description={description} disabled={disabled || busy} onClick={() => void run(id, download)}>
                  {result?.id === id && result.phase === 'error' ? `Retry ${label.toLowerCase()}` : label}
                </LibraryAction>
                {feedback(id)}
              </div>
            ))}
            <div>
              <LibraryAction icon={<FileText size={18} />} disabled={!user || !canExport || busy} onClick={() => void run('docs')}>
                {ready ? 'Export to Google Docs' : 'Export draft to Google Docs'}
              </LibraryAction>
              {feedback('docs')}
            </div>
            <LibraryAction icon={<Film size={18} />} description="Choose scenes, narration, and video format" disabled={!canExport || busy} onClick={() => dismiss(onVideo)}>
              Export video
            </LibraryAction>
          </div>
        </>
      )}
    </LibraryDialog>
  );
}
