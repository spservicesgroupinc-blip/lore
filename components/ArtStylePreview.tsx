import type { ChildrensArtStylePreset } from '../types';
import './art-style-preview.css';

export function ArtStylePreview({ preset }: { preset: Exclude<ChildrensArtStylePreset, 'custom'> }) {
  return <span aria-hidden="true" className="art-style-preview" data-style={preset} />;
}
