import { BookOpen, Image as ImageIcon } from 'lucide-react';
import type { PicturePage } from '../types';
import { toDataUri } from '../services/kidsPresets';
import { LibraryDialog } from './LibraryChrome';

interface PicturePagesDialogProps {
  pages: PicturePage[];
  selectedId?: string;
  onSelect: (id: string) => void;
  onClose: () => void;
  cover?: { image?: string; onSelect: () => void };
}

export function PicturePagesDialog({ pages, selectedId, onSelect, onClose, cover }: PicturePagesDialogProps) {
  return (
    <LibraryDialog title="Pages" onClose={onClose}>
      {(dismiss) => (
        <div className="picture-page-grid">
          {cover && (
            <button type="button" aria-current={selectedId === undefined ? 'page' : undefined} onClick={() => dismiss(cover.onSelect)}>
              <span className="picture-page-thumb">
                {cover.image ? <img src={toDataUri(cover.image)} alt="" loading="lazy" /> : <BookOpen size={22} aria-hidden="true" />}
              </span>
              <strong>Front cover</strong>
            </button>
          )}
          {pages.map((page) => (
            <button type="button" key={page.id} aria-current={selectedId === page.id ? 'page' : undefined} onClick={() => dismiss(() => onSelect(page.id))}>
              <span className="picture-page-thumb">
                {page.imageBase64 ? <img src={toDataUri(page.imageBase64)} alt="" loading="lazy" /> : <ImageIcon size={22} aria-hidden="true" />}
              </span>
              <strong>Page {page.pageNumber}</strong>
              <span className="picture-page-excerpt">{page.storyText}</span>
            </button>
          ))}
        </div>
      )}
    </LibraryDialog>
  );
}
