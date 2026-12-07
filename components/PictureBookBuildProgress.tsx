import { AlertCircle, ChevronLeft } from 'lucide-react';
import type { BookProject } from '../types';
import { toDataUri } from '../services/kidsPresets';
import { getPictureBookBuildProgress, isPictureBookBuilding } from '../services/pictureBookBuild';

export function PictureBookBuildProgress({ project, queued, onBack, onRetry, onEdit }: {
  project: BookProject;
  queued?: boolean;
  onBack: () => void;
  onRetry: () => void;
  onEdit: () => void;
}) {
  const build = project.pictureBookBuild;
  const running = isPictureBookBuilding(build);
  const { label, completed, total, target, illustrated } = getPictureBookBuildProgress(project);
  const pages = project.picturePages ?? [];
  const failed = pages.filter((page) => page.imageStatus === 'error');

  return (
    <div className="picture-creation picture-build-status lore-editor" data-kind="picture">
      <header className="creation-header">
        <button type="button" className="lore-icon-button" aria-label="Back to Library" onClick={onBack}><ChevronLeft size={21} aria-hidden="true" /></button>
        <span>Book creation</span>
      </header>
      <main className="creation-main mobile-action-content">
        <h1>{project.title}</h1>
        <div className="picture-build-meter">
          <p role="status">{queued ? 'Queued to create your book' : label}</p>
          <progress value={completed} max={total} aria-label="Book creation progress" />
          <p className="creation-muted">{illustrated} of {target} pages illustrated</p>
        </div>
        {running && !queued && <p className="creation-muted">You can return to the Library while Lore works.</p>}
        {pages.length > 0 && (
          <div className="picture-build-thumbnails" aria-label="Completed illustrations">
            {project.outline?.coverImage && <span><img src={toDataUri(project.outline.coverImage)} alt="Front cover" /></span>}
            {pages.map((page) => (
              <span key={page.id} data-failed={page.imageStatus === 'error' || undefined} aria-label={`Page ${page.pageNumber}`}>
                {page.imageBase64 ? <img src={toDataUri(page.imageBase64)} alt="" loading="lazy" /> : page.imageStatus === 'error' ? <AlertCircle size={16} aria-hidden="true" /> : page.pageNumber}
              </span>
            ))}
            {project.outline?.backCoverImage && <span><img src={toDataUri(project.outline.backCoverImage)} alt="Back cover" /></span>}
          </div>
        )}
        {!running && (
          <div className="picture-build-errors" role="alert">
            {build?.error && <p>{build.error}</p>}
            {build?.coverError && build.coverError !== build.error && <p>{build.coverError}</p>}
            {!!failed.length && <p>{failed.length === 1 ? `Page ${failed[0].pageNumber} needs another try.` : `Pages ${failed.map((page) => page.pageNumber).join(', ')} need another try.`}</p>}
          </div>
        )}
        <div className="picture-build-actions mobile-action-bar">
          {running ? (
            <button type="button" className="library-primary" onClick={onBack}>Go to Library</button>
          ) : (
            <>
              <button type="button" className="library-primary" onClick={onRetry}>Retry {pages.length ? 'unfinished work' : 'writing'}</button>
              <button type="button" className="library-secondary" onClick={onEdit}>{pages.length ? 'Edit book' : 'Edit book setup'}</button>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
