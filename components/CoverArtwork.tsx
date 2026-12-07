import type { BookOutline } from '../types';
import { toDataUri } from '../services/kidsPresets';

type CoverArt = Pick<BookOutline, 'coverImage' | 'backCoverImage'>;

export type GenerateCoverAction = (regenerateBoth?: boolean) => void;

export function RegenerateCoverPair({ outline, disabled, onGenerate }: {
  outline?: CoverArt | null;
  disabled: boolean;
  onGenerate: GenerateCoverAction;
}) {
  if (!outline?.coverImage || outline.backCoverImage) return null;
  return (
    <button type="button" className="library-text-button" disabled={disabled} onClick={() => onGenerate(true)}>
      Regenerate both covers
    </button>
  );
}

export function coverActionLabel(outline: CoverArt | null | undefined, busy: boolean) {
  if (busy) return 'Generating cover artwork…';
  if (!outline?.coverImage) return 'Generate front & back covers';
  return outline.backCoverImage ? 'Regenerate both covers' : 'Generate matching back cover';
}

export function CoverArtwork({ outline, className = '' }: { outline?: CoverArt | null; className?: string }) {
  const images = [['Front cover', outline?.coverImage], ['Back cover', outline?.backCoverImage]];
  if (!outline?.coverImage && !outline?.backCoverImage) return null;
  return (
    <div className={`flex flex-wrap items-start gap-3 ${className}`}>
      {images.map(([label, image]) => image && (
        <figure className="min-w-0 flex-1" key={label}>
          <img className="block w-full rounded-md border border-slate-200" src={toDataUri(image)} alt={label} />
          <figcaption className="mt-1 text-xs text-slate-700">{label}</figcaption>
        </figure>
      ))}
    </div>
  );
}
