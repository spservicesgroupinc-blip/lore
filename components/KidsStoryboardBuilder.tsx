import React from 'react';
import {
  BookOutline,
  CharacterBibleEntry,
  ChildrensConfig,
  PicturePage,
  PicturePageLayout,
} from '../types';
import {
  calculateKdpInteriorPages,
  getTrimSpec,
  PICTURE_PAGE_LAYOUTS,
  toDataUri,
} from '../services/kidsPresets';
import { getCharacterSheetImage } from '../services/characterVault';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  Image as ImageIcon,
  Loader2,
  Plus,
  RefreshCw,
  Shirt,
  Trash2,
  Users,
  Wand2,
} from 'lucide-react';

interface KidsStoryboardBuilderProps {
  outline: BookOutline;
  config: ChildrensConfig;
  characterBible: CharacterBibleEntry[];
  pages: PicturePage[];
  authorName: string;
  onAuthorNameChange: (name: string) => void;
  onUpdateOutline: (outline: BookOutline) => void;
  onUpdateConfig: (updates: Partial<ChildrensConfig>) => void;
  onUpdatePages: (pages: PicturePage[]) => void;
  onRegenerateStoryboard: () => void;
  isRegenerating: boolean;
  onGenerateCover: () => void;
  isGeneratingCover: boolean;
  onContinueToStudio: () => void;
}

const generateId = () => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
};

export const KidsStoryboardBuilder: React.FC<KidsStoryboardBuilderProps> = ({
  outline,
  config,
  characterBible,
  pages,
  authorName,
  onAuthorNameChange,
  onUpdateOutline,
  onUpdateConfig,
  onUpdatePages,
  onRegenerateStoryboard,
  isRegenerating,
  onGenerateCover,
  isGeneratingCover,
  onContinueToStudio,
}) => {
  const kdpSummary = calculateKdpInteriorPages(pages);
  const trim = getTrimSpec(config.trimSize);

  const reindex = (list: PicturePage[]): PicturePage[] =>
    list.map((p, idx) => ({ ...p, pageNumber: idx + 1 }));

  const updatePage = (id: string, updates: Partial<PicturePage>) => {
    onUpdatePages(pages.map((p) => (p.id === id ? { ...p, ...updates } : p)));
  };

  const toggleCharacterOnPage = (page: PicturePage, charId: string) => {
    const exists = page.characterIds.includes(charId);
    const nextIds = exists
      ? page.characterIds.filter((id) => id !== charId)
      : [...page.characterIds, charId];
    const nextOverrides = { ...(page.outfitOverrides || {}) };
    if (exists) {
      delete nextOverrides[charId];
    }
    updatePage(page.id, {
      characterIds: nextIds,
      outfitOverrides:
        Object.keys(nextOverrides).length > 0 ? nextOverrides : undefined,
    });
  };

  const handlePageOutfitOverride = (
    page: PicturePage,
    charId: string,
    outfitId: string
  ) => {
    const nextOverrides = { ...(page.outfitOverrides || {}) };
    if (!outfitId) {
      delete nextOverrides[charId];
    } else {
      nextOverrides[charId] = outfitId;
    }
    updatePage(page.id, {
      outfitOverrides:
        Object.keys(nextOverrides).length > 0 ? nextOverrides : undefined,
    });
  };

  const hasFacingPages = pages.some(
    (p) => p.layout === 'facing-text-left-art-right'
  );

  const convertAllToFullBleed = () => {
    onUpdatePages(
      pages.map((p) =>
        p.layout === 'facing-text-left-art-right'
          ? { ...p, layout: 'full-bleed-text-bottom' }
          : p
      )
    );
  };

  const addPage = () => {
    const prevLayout = pages[pages.length - 1]?.layout;
    const defaultLayout: PicturePageLayout =
      prevLayout && prevLayout !== 'facing-text-left-art-right'
        ? prevLayout
        : 'full-bleed-text-bottom';
    const newPage: PicturePage = {
      id: generateId(),
      pageNumber: pages.length + 1,
      storyText: '',
      illustrationPrompt:
        'Warm storybook scene matching the book art style. No text, letters, words, logos, or watermarks inside the illustration.',
      characterIds: characterBible[0] ? [characterBible[0].id] : [],
      layout: defaultLayout,
      imageStatus: 'idle',
    };
    onUpdatePages(reindex([...pages, newPage]));
  };

  const deletePage = (id: string) => {
    onUpdatePages(reindex(pages.filter((p) => p.id !== id)));
  };

  const movePage = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= pages.length) return;
    const copy = [...pages];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    onUpdatePages(reindex(copy));
  };

  return (
    <div className="editor-storyboard max-w-5xl mx-auto space-y-5 sm:space-y-8">
      <div className="editor-heading">
        <span className="editor-step-eyebrow">Step 2 of 3</span>
        <h1>Review your story</h1>
        <p>Polish the read-aloud text first. Art direction and character controls are available on each page when you need them.</p>
      </div>

      <div className="editor-outline-cover">
        <div className="flex flex-col-reverse md:flex-row gap-5 md:gap-8 items-start">
          {/* Cover Preview */}
          <div className="w-full md:w-56 shrink-0 flex flex-col items-center">
            <div
              className="w-36 max-w-full md:w-56 rounded-xl overflow-hidden border-2 border-slate-200 bg-slate-50 shadow-md flex items-center justify-center relative"
              style={{ aspectRatio: `${trim.widthIn} / ${trim.heightIn}` }}
            >
              {outline.coverImage ? (
                <img
                  src={toDataUri(outline.coverImage)}
                  alt="Children's Book Cover"
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="text-center p-4 text-slate-400">
                  <ImageIcon size={32} className="mx-auto mb-2 opacity-60" />
                  <p className="text-xs font-semibold">
                    {trim.shortLabel} Front Cover
                  </p>
                </div>
              )}
              {isGeneratingCover && (
                <div className="absolute inset-0 bg-white/85 backdrop-blur-xs flex flex-col items-center justify-center text-blue-600">
                  <Loader2 size={28} className="animate-spin mb-2" />
                  <span className="text-xs font-bold">Painting Cover...</span>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={onGenerateCover}
              disabled={isGeneratingCover}
              className="mt-3 w-full py-2.5 px-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm transition-colors disabled:opacity-50"
            >
              {isGeneratingCover ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Wand2 size={14} />
              )}
              {outline.coverImage ? 'Regenerate Cover Art' : 'Generate Cover Art'}
            </button>
            <span className="text-[11px] text-slate-400 mt-1.5 text-center">
              Flat 2D print cover ({trim.aspectRatio}) with character refs
            </span>
          </div>

          {/* Book Metadata Fields */}
          <div className="flex-1 w-full space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-widest text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-full">
                Storyboard Draft · Ages {config.ageGroup} · {trim.shortLabel}
              </span>
              <button
                type="button"
                onClick={onRegenerateStoryboard}
                disabled={isRegenerating}
                className="text-xs font-bold text-blue-600 hover:text-blue-800 bg-blue-50 hover:bg-blue-100 px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-colors disabled:opacity-50"
              >
                <RefreshCw
                  size={13}
                  className={isRegenerating ? 'animate-spin' : ''}
                />
                {isRegenerating ? 'Regenerating...' : 'Regenerate Storyboard'}
              </button>
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                Book Title
              </label>
              <input
                type="text"
                aria-label="Storyboard book title"
                value={outline.title}
                onChange={(e) =>
                  onUpdateOutline({ ...outline, title: e.target.value })
                }
                className="w-full text-2xl sm:text-3xl font-serif font-bold text-slate-900 bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 focus:bg-white focus:ring-2 focus:ring-blue-400 outline-none"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                  Author Credit (Cover &amp; Title Page)
                </label>
                <input
                  type="text"
                  aria-label="Author credit"
                  value={authorName}
                  onChange={(e) => onAuthorNameChange(e.target.value)}
                  placeholder="Author / Creator name"
                  className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm font-medium text-slate-800 focus:bg-white focus:ring-2 focus:ring-blue-400 outline-none"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                  Dedication Line
                </label>
                <input
                  type="text"
                  aria-label="Dedication line"
                  value={config.dedication || ''}
                  onChange={(e) => onUpdateConfig({ dedication: e.target.value })}
                  placeholder="For every curious little explorer..."
                  className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm italic text-slate-700 focus:bg-white focus:ring-2 focus:ring-blue-400 outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                Back-Cover Synopsis
              </label>
              <textarea
                aria-label="Back-cover synopsis"
                value={outline.description}
                onChange={(e) =>
                  onUpdateOutline({ ...outline, description: e.target.value })
                }
                rows={2}
                className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-700 focus:bg-white focus:ring-2 focus:ring-blue-400 outline-none"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Page Count Summary Banner */}
      <div
        className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs ${
          kdpSummary.needsPadding
            ? 'bg-blue-50 border-blue-200 text-blue-950'
            : 'bg-emerald-50 border-emerald-200 text-emerald-900'
        }`}
      >
        <div className="flex items-center gap-2 font-medium">
          <CheckCircle2
            size={16}
            className={kdpSummary.needsPadding ? 'text-blue-600 shrink-0' : 'text-emerald-600 shrink-0'}
          />
          <span>
            <strong>{pages.length}</strong> illustrated story{' '}
            {pages.length === 1 ? 'page' : 'pages'} →{' '}
            <strong>{kdpSummary.rawTotalPages}</strong> total interior pages
            ({kdpSummary.frontMatterPages} front matter + {kdpSummary.storyInteriorPages}{' '}
            story + {kdpSummary.closingEndPages} end matter).
            {kdpSummary.needsPadding
              ? ' Short-format book ready to export as-is (optional 24p auto-pad available for KDP paperbacks).'
              : ' Ready for digital, home print, and KDP 24+ page paperbacks.'}
          </span>
        </div>
        <span className="font-mono text-[11px] opacity-80">
          Target: {config.targetPageCount}p
        </span>
      </div>

      {/* Page-by-Page Storyboard List */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold uppercase tracking-wider text-slate-500">
            Page-by-Page Storyboard ({pages.length})
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            {hasFacingPages && (
              <button
                type="button"
                onClick={convertAllToFullBleed}
                className="flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 transition-colors"
                title="Switch all pages to full-bleed art so every single page is illustrated"
              >
                <Wand2 size={13} />
                Illustrate Every Page
              </button>
            )}
            <button
              type="button"
              onClick={addPage}
              className="flex items-center gap-1.5 text-xs font-bold px-3.5 py-2 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 transition-colors"
            >
              <Plus size={14} />
              Add Page
            </button>
          </div>
        </div>

        <div className="space-y-4">
          {pages.map((page, index) => (
            <div
              key={page.id}
              className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs hover:border-blue-200 transition-colors"
            >
              {/* Top row */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-4 border-b border-slate-100">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="w-7 h-7 rounded-lg bg-blue-950 text-white text-xs font-bold flex items-center justify-center">
                    {page.pageNumber}
                  </span>
                  <span className="font-bold text-sm text-slate-800">
                    {page.layout === 'facing-text-left-art-right'
                      ? `Spread ${page.pageNumber} (2 Interior Pages)`
                      : `Page ${page.pageNumber}`}
                  </span>
                  {page.imageBase64 && (
                    <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                      Illustrated
                    </span>
                  )}
                </div>

                <div className="editor-storyboard-page-tools">
                  <button
                    type="button"
                    disabled={index === 0}
                    onClick={() => movePage(index, -1)}
                    className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg disabled:opacity-30 transition-colors"
                    aria-label="Move page up" title="Move page up"
                  >
                    <ArrowUp size={15} />
                  </button>
                  <button
                    type="button"
                    disabled={index === pages.length - 1}
                    onClick={() => movePage(index, 1)}
                    className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg disabled:opacity-30 transition-colors"
                    aria-label="Move page down" title="Move page down"
                  >
                    <ArrowDown size={15} />
                  </button>
                  <button
                    type="button"
                    onClick={() => deletePage(page.id)}
                    className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                    aria-label="Delete page" title="Delete page"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                  Read-aloud text
                </label>
                <textarea
                  aria-label={`Story text for page ${page.pageNumber}`}
                  value={page.storyText}
                  onChange={(e) =>
                    updatePage(page.id, { storyText: e.target.value })
                  }
                  rows={3}
                  placeholder="Write the read-aloud text for this page..."
                  className="w-full p-3 bg-white border border-slate-200 rounded-lg font-serif text-sm sm:text-base text-slate-800 leading-relaxed focus:ring-2 focus:ring-blue-400 outline-none"
                />
              </div>

              <details className="storyboard-art-direction">
                <summary>
                  <span>Art direction &amp; characters <small>Optional</small></span>
                  <ChevronDown size={16} aria-hidden="true" />
                </summary>
                <div className="storyboard-art-direction-body">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5" htmlFor={`page-layout-${page.id}`}>Page layout</label>
                    <select
                      id={`page-layout-${page.id}`}
                      aria-label={`Layout for page ${page.pageNumber}`}
                      value={page.layout}
                      onChange={(e) =>
                        updatePage(page.id, {
                          layout: e.target.value as PicturePageLayout,
                        })
                      }
                      className="w-full text-sm font-medium bg-white border border-slate-200 rounded-lg px-3 py-2.5 text-slate-700 outline-none focus:ring-2 focus:ring-blue-400"
                    >
                      {PICTURE_PAGE_LAYOUTS.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                      Illustration prompt
                    </label>
                    <textarea
                      aria-label={`Illustration prompt for page ${page.pageNumber}`}
                      value={page.illustrationPrompt}
                      onChange={(e) =>
                        updatePage(page.id, {
                          illustrationPrompt: e.target.value,
                        })
                      }
                      rows={4}
                      placeholder="Describe the scene, lighting, character poses, and open negative space..."
                      className="w-full p-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-700 leading-relaxed focus:ring-2 focus:ring-blue-400 outline-none"
                    />
                  </div>

              {/* Character Assignment Chips & Per-Page Outfit Overrides */}
              {characterBible.length > 0 && (
                <div className="mt-3 pt-3 border-t border-slate-100 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1 mr-1">
                      <Users size={12} />
                      Characters on Page:
                    </span>
                    {characterBible.map((char) => {
                      const selected = page.characterIds.includes(char.id);
                      const sheet = getCharacterSheetImage(char);
                      return (
                        <button
                          key={char.id}
                          type="button"
                          onClick={() => toggleCharacterOnPage(page, char.id)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border transition-all ${
                            selected
                              ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                              : 'bg-slate-50 text-slate-600 border-slate-200 hover:border-blue-300'
                          }`}
                        >
                          {sheet && (
                            <img
                              src={toDataUri(sheet)}
                              alt=""
                              referrerPolicy="no-referrer"
                              className="w-4 h-4 rounded-full object-cover bg-white"
                            />
                          )}
                          {char.name || 'Unnamed'}
                        </button>
                      );
                    })}
                  </div>

                  {(() => {
                    const charsWithOutfits = characterBible.filter(
                      (c) =>
                        page.characterIds.includes(c.id) &&
                        Array.isArray(c.outfits) &&
                        c.outfits.length > 1
                    );
                    if (charsWithOutfits.length === 0) return null;
                    return (
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
                        <span className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                          <Shirt size={12} className="text-blue-600" />
                          Page Outfit Override:
                        </span>
                        {charsWithOutfits.map((char) => {
                          const outfits = char.outfits || [];
                          const bookDefault =
                            (char.activeOutfitId &&
                              outfits.find((o) => o.id === char.activeOutfitId)) ||
                            outfits[0];
                          const currentOverride = page.outfitOverrides?.[char.id] || '';
                          return (
                            <label
                              key={char.id}
                              className="inline-flex items-center gap-1.5 text-xs text-slate-700"
                            >
                              <span className="font-semibold">
                                {char.name || 'Character'}:
                              </span>
                              <select
                                value={currentOverride}
                                onChange={(e) =>
                                  handlePageOutfitOverride(page, char.id, e.target.value)
                                }
                                className="px-2 py-1 bg-slate-50 border border-slate-200 rounded-md text-xs font-medium text-slate-800 focus:bg-white focus:ring-2 focus:ring-blue-400 outline-none"
                              >
                                <option value="">
                                  Book default ({bookDefault?.name || 'Everyday'})
                                </option>
                                {outfits.map((outfit) => (
                                  <option key={outfit.id} value={outfit.id}>
                                    {outfit.name}
                                  </option>
                                ))}
                              </select>
                            </label>
                          );
                        })}
                      </div>
                    );
                  })()}
                </div>
              )}
                </div>
              </details>
            </div>
          ))}
        </div>

        <div className="flex justify-center pt-2">
          <button
            type="button"
            onClick={addPage}
            className="flex items-center gap-2 text-slate-500 hover:text-blue-600 font-bold border-2 border-dashed border-slate-200 hover:border-blue-300 px-6 py-3 rounded-xl transition-all hover:bg-blue-50 text-sm"
          >
            <Plus size={16} />
            Add Another Page
          </button>
        </div>
      </div>

      <div className="editor-stage-action">
        <button
          type="button"
          onClick={onContinueToStudio}
          disabled={pages.length === 0}
          className="editor-primary"
        >
          Continue to illustration <Wand2 size={17} aria-hidden="true" />
        </button>
        <p>Next, generate artwork and prepare your book for export.</p>
      </div>
    </div>
  );
};
