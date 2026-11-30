import React, { useMemo, useState } from 'react';
import { VaultCharacter } from '../types';
import { CHILDRENS_ART_STYLE_PRESETS, toDataUri } from '../services/kidsPresets';
import {
  Copy,
  Edit3,
  Image as ImageIcon,
  Lock,
  Plus,
  Search,
  Trash2,
  Unlock,
  Users,
} from 'lucide-react';

interface CharacterVaultViewProps {
  characters: VaultCharacter[];
  onCreateNew: () => void;
  onEdit: (character: VaultCharacter) => void;
  onDuplicate: (character: VaultCharacter) => void;
  onToggleLock: (character: VaultCharacter) => void;
  onDelete: (id: string) => void;
}

type VaultFilter = 'all' | 'locked' | 'draft';

export const CharacterVaultView: React.FC<CharacterVaultViewProps> = ({
  characters,
  onCreateNew,
  onEdit,
  onDuplicate,
  onToggleLock,
  onDelete,
}) => {
  const [statusFilter, setStatusFilter] = useState<VaultFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const lockedCount = useMemo(
    () => characters.filter((c) => c.status === 'locked').length,
    [characters]
  );
  const draftCount = characters.length - lockedCount;

  const filteredCharacters = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...characters]
      .sort((a, b) => (b.lastModified || 0) - (a.lastModified || 0))
      .filter((c) => {
        if (statusFilter === 'locked' && c.status !== 'locked') return false;
        if (statusFilter === 'draft' && c.status !== 'draft') return false;
        if (!q) return true;
        return (
          c.name.toLowerCase().includes(q) ||
          (c.role || '').toLowerCase().includes(q) ||
          (c.seriesTag || '').toLowerCase().includes(q)
        );
      });
  }, [characters, statusFilter, searchQuery]);

  const getArtStyleLabel = (presetId: string) =>
    CHILDRENS_ART_STYLE_PRESETS.find((p) => p.id === presetId)?.label || presetId;

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-1 min-w-0">
          <div className="grid grid-cols-3 sm:inline-flex items-center bg-slate-200/70 sm:bg-white sm:border sm:border-slate-200 rounded-xl sm:rounded-lg p-1">
            <button
              type="button"
              aria-pressed={statusFilter === 'all'}
              onClick={() => setStatusFilter('all')}
              className={`min-h-[38px] sm:min-h-0 px-3 py-1.5 rounded-lg sm:rounded-md text-xs font-semibold transition-colors whitespace-nowrap tabular-nums ${
                statusFilter === 'all'
                  ? 'bg-white sm:bg-blue-950 text-slate-900 sm:text-white shadow-xs sm:shadow-none'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All ({characters.length})
            </button>
            <button
              type="button"
              aria-pressed={statusFilter === 'locked'}
              onClick={() => setStatusFilter('locked')}
              className={`min-h-[38px] sm:min-h-0 px-3 py-1.5 rounded-lg sm:rounded-md text-xs font-semibold transition-colors whitespace-nowrap tabular-nums ${
                statusFilter === 'locked'
                  ? 'bg-white sm:bg-blue-950 text-slate-900 sm:text-white shadow-xs sm:shadow-none'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Locked ({lockedCount})
            </button>
            <button
              type="button"
              aria-pressed={statusFilter === 'draft'}
              onClick={() => setStatusFilter('draft')}
              className={`min-h-[38px] sm:min-h-0 px-3 py-1.5 rounded-lg sm:rounded-md text-xs font-semibold transition-colors whitespace-nowrap tabular-nums ${
                statusFilter === 'draft'
                  ? 'bg-white sm:bg-blue-950 text-slate-900 sm:text-white shadow-xs sm:shadow-none'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Drafts ({draftCount})
            </button>
          </div>

          {characters.length > 0 && (
            <div className="relative w-full sm:w-56">
              <Search
                size={15}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
              />
              <input
                type="search"
                aria-label="Search characters"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by name or series..."
                className="min-h-[42px] sm:h-9 sm:min-h-0 pl-9 pr-3 bg-white border border-slate-200 rounded-xl sm:rounded-lg text-sm sm:text-xs text-slate-800 placeholder:text-slate-400 focus:ring-2 focus:ring-blue-400 outline-none w-full"
              />
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onCreateNew}
          className="inline-flex items-center justify-center gap-1.5 px-4 min-h-[44px] sm:min-h-0 sm:py-2 rounded-xl sm:rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm sm:text-xs font-semibold transition-colors shadow-xs whitespace-nowrap shrink-0 w-full sm:w-auto"
        >
          <Plus size={16} />
          New Character
        </button>
      </div>

      {/* Empty State */}
      {characters.length === 0 ? (
        <div className="text-center py-16 sm:py-20 px-6 bg-white rounded-xl border border-dashed border-slate-300">
          <div className="w-14 h-14 bg-blue-50 rounded-xl flex items-center justify-center mx-auto mb-4 text-blue-600">
            <Users size={26} strokeWidth={1.75} />
          </div>
          <h3 className="text-lg font-serif font-bold text-slate-900 mb-2">
            Your Character Vault is empty
          </h3>
          <p className="text-slate-500 text-sm max-w-md mx-auto mb-6 leading-relaxed">
            Design a character once from a text prompt or 1–3 real photos, lock their 3-view turnaround sheet, and drop them into any children&apos;s book with identical markings and outfits.
          </p>
          <button
            type="button"
            onClick={onCreateNew}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold transition-colors"
          >
            <Plus size={16} />
            Create Your First Character
          </button>
        </div>
      ) : filteredCharacters.length === 0 ? (
        <div className="text-center py-14 px-6 bg-white rounded-xl border border-slate-200">
          <p className="text-sm text-slate-600 font-medium">
            No characters match your current filter.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredCharacters.map((char) => {
            const isLocked = char.status === 'locked';
            return (
              <div
                key={char.id}
                className="bg-white rounded-xl border border-slate-200 hover:border-blue-300 transition-all overflow-hidden flex flex-col"
              >
                {/* 3-View Turnaround Sheet Preview */}
                <button
                  type="button"
                  onClick={() => onEdit(char)}
                  aria-label={`Open ${char.name || 'untitled character'}`}
                  className="w-full aspect-[16/10] bg-white border-b border-slate-100 relative flex items-center justify-center overflow-hidden group text-left"
                >
                  {char.turnaroundSheetUrl ? (
                    <img
                      src={toDataUri(char.turnaroundSheetUrl)}
                      alt={`${char.name} turnaround sheet`}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain bg-white group-hover:scale-[1.02] transition-transform duration-200"
                    />
                  ) : (
                    <div className="text-center text-slate-400 p-4">
                      <ImageIcon size={26} className="mx-auto mb-1.5 opacity-50" />
                      <span className="text-xs font-medium block">
                        No turnaround sheet yet
                      </span>
                    </div>
                  )}
                </button>

                {/* Character Summary (Clean Unboxed Metadata) */}
                <div className="p-5 flex-1 flex flex-col">
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onEdit(char)}
                      className="text-left group min-w-0"
                    >
                      <h3 className="font-serif font-bold text-lg text-slate-900 group-hover:text-blue-700 transition-colors leading-snug break-words">
                        {char.name || 'Untitled Character'}
                      </h3>
                    </button>
                    <span
                      className={`text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1 ${
                        isLocked ? 'text-emerald-700' : 'text-slate-500'
                      }`}
                    >
                      {isLocked ? <Lock size={12} /> : <Unlock size={12} />}
                      {isLocked ? 'Locked' : 'Draft'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 mt-1">
                    <span>{char.role || 'Character'}</span>
                    {char.seriesTag && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-slate-700 font-medium">
                          {char.seriesTag}
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>{getArtStyleLabel(char.lockedArtStyle)}</span>
                  </div>

                  {char.visualDNA?.neverChangeRules ? (
                    <p className="text-xs text-slate-600 mt-3 line-clamp-2 leading-relaxed">
                      {char.visualDNA.neverChangeRules}
                    </p>
                  ) : char.visualDNA?.faceAndFeatures ? (
                    <p className="text-xs text-slate-600 mt-3 line-clamp-2 leading-relaxed">
                      {char.visualDNA.faceAndFeatures}
                    </p>
                  ) : null}

                  <div className="mt-auto pt-4 flex items-center justify-between text-xs text-slate-500">
                    <span className="tabular-nums">
                      {(char.outfits || []).length}{' '}
                      {(char.outfits || []).length === 1 ? 'outfit' : 'outfits'}
                    </span>
                    {char.sourcePhotoData && (
                      <span>Photo reference attached</span>
                    )}
                  </div>
                </div>

                {/* Action Footer */}
                <div className="px-4 py-3 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onEdit(char)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-blue-300 text-slate-700 hover:text-blue-700 text-xs font-semibold transition-colors whitespace-nowrap"
                  >
                    <Edit3 size={13} />
                    Edit
                  </button>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onToggleLock(char)}
                      disabled={!isLocked && !char.turnaroundSheetUrl}
                      className="p-2 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded-lg transition-colors disabled:opacity-35"
                      title={
                        isLocked
                          ? 'Unlock character for editing'
                          : char.turnaroundSheetUrl
                            ? 'Lock character'
                            : 'Generate a turnaround sheet before locking'
                      }
                      aria-label={isLocked ? 'Unlock character' : 'Lock character'}
                    >
                      {isLocked ? <Unlock size={15} /> : <Lock size={15} />}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDuplicate(char)}
                      className="p-2 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded-lg transition-colors"
                      title="Duplicate character"
                      aria-label="Duplicate character"
                    >
                      <Copy size={15} />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDelete(char.id)}
                      className="p-2 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                      title="Delete character"
                      aria-label="Delete character"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
