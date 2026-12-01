import React, { useEffect, useId, useRef, useState } from 'react';
import {
  BookProject,
  CharacterBibleEntry,
  ChildrensBackdropStyle,
  ChildrensConfig,
  ChildrensFontFamily,
  CloudExportRecord,
  PicturePage,
  PicturePageLayout,
  User,
} from '../types';
import {
  CHILDRENS_FONT_OPTIONS,
  composePageIllustrationPrompt,
  compressImageBase64,
  getTrimSpec,
  getTypographyFontClass,
  ImageBandPalette,
  PICTURE_PAGE_LAYOUTS,
  sampleImageBandPalette,
  toDataUri,
} from '../services/kidsPresets';
import {
  collectOrderedReferencesForPage,
  composeFixCharacterPrompt,
  getCharacterSheetImage,
} from '../services/characterVault';
import {
  generateImageWithMeta,
  generateSpeech,
  refineChapterText,
} from '../services/ai';
import {
  exportKidsBookToDocx,
  exportKidsBookToGoogleDocs,
  exportKidsBookToKdpPdf,
  exportKidsCoverPdf,
  exportKidsCoverPng,
  getKdpReadinessSummary,
  getKidsExportReadiness,
} from '../services/kidsExport';
import { Notification } from './Notification';
import { CartoonMovieStudio } from './CartoonMovieStudio';
import { LibraryAction, LibraryDialog } from './LibraryChrome';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Download,
  FileDown,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  Menu,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Ruler,
  Sliders,
  Sparkles,
  Square,
  Type,
  UserCheck,
  Volume2,
  Wand2,
  X,
} from 'lucide-react';

interface KidsBookStudioProps {
  project: BookProject;
  config: ChildrensConfig;
  characterBible: CharacterBibleEntry[];
  pages: PicturePage[];
  user?: User;
  onUpdateProject: (updates: Partial<BookProject>) => void;
  onUpdateConfig: (updates: Partial<ChildrensConfig>) => void;
  onPatchPage: (pageId: string, getUpdates: (page: PicturePage) => Partial<PicturePage>) => void;
  onGenerateCover: () => void;
  isGeneratingCover: boolean;
  onExportSaved?: (record: CloudExportRecord) => void;
}

const kidsAudioCache = new Map<string, AudioBuffer>();

function decodeBase64Bytes(base64: string): Uint8Array {
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return new Uint8Array(0);
  }
}

async function decodeAudioBuffer(
  data: Uint8Array,
  ctx: AudioContext,
  sampleRate = 24000
): Promise<AudioBuffer> {
  try {
    const arrayBuffer = new Uint8Array(data).buffer;
    return await ctx.decodeAudioData(arrayBuffer);
  } catch {
    // Fallback for headerless raw L16 PCM
  }

  let byteLength = data.byteLength;
  if (byteLength % 2 !== 0) byteLength -= 1;
  const int16 = new Int16Array(data.buffer, data.byteOffset, byteLength / 2);
  const buffer = ctx.createBuffer(1, int16.length, sampleRate);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < int16.length; i++) {
    channel[i] = int16[i] / 32768.0;
  }
  return buffer;
}

const LEGACY_VOICE_MAP: Record<string, string> = {
  nova: 'Kore',
  echo: 'Puck',
  onyx: 'Fenrir',
  fable: 'Charon',
  shimmer: 'Zephyr',
  alloy: 'Aoede',
};

const resolveVoice = (voice?: string) => {
  if (!voice) return 'Kore';
  return LEGACY_VOICE_MAP[voice] || voice;
};

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const KidsBookStudio: React.FC<KidsBookStudioProps> = ({
  project,
  config,
  characterBible,
  pages,
  user,
  onUpdateProject,
  onUpdateConfig,
  onPatchPage,
  onGenerateCover,
  isGeneratingCover,
  onExportSaved,
}) => {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const fieldId = useId();
  const [isSidebarOpen, setIsSidebarOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [viewMode, setViewMode] = useState<'spread' | 'single'>(() =>
    typeof window !== 'undefined' && window.innerWidth < 768 ? 'single' : 'spread'
  );
  const [showKdpGuides, setShowKdpGuides] = useState(false);
  const [showTypographyPanel, setShowTypographyPanel] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [showMovieStudio, setShowMovieStudio] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 767px)');
    const onChange = (e: MediaQueryListEvent) => setIsMobileViewport(e.matches);
    setIsMobileViewport(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const [bandPalettes, setBandPalettes] = useState<Record<string, ImageBandPalette>>({});

  // Batch & single art generation state
  const [isBatchGenerating, setIsBatchGenerating] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const [tweakInstruction, setTweakInstruction] = useState('');
  const [polishInstruction, setPolishInstruction] = useState('');
  const [isPolishing, setIsPolishing] = useState(false);

  // Targeted "Fix Character" state
  const [showFixCharacter, setShowFixCharacter] = useState(false);
  const [fixInstruction, setFixInstruction] = useState('');
  const [isFixingCharacter, setIsFixingCharacter] = useState(false);

  // Export states
  const [exportingKind, setExportingKind] = useState<string | null>(null);
  const [notification, setNotification] = useState<{
    message: string;
    type: 'error' | 'success';
  } | null>(null);

  // Audio & Auto-Read state
  const [isPlaying, setIsPlaying] = useState(false);
  const [audioLoading, setAudioLoading] = useState(false);
  const [autoReadBook, setAutoReadBook] = useState(false);

  const cancelBatchRef = useRef(false);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const pagesRef = useRef<PicturePage[]>(pages);
  pagesRef.current = pages;

  const autoReadRef = useRef(autoReadBook);
  autoReadRef.current = autoReadBook;

  const audioContextRef = useRef<AudioContext | null>(null);
  const audioSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const playbackRequestId = useRef(0);

  const safeIndex = Math.min(selectedIndex, Math.max(0, pages.length - 1));
  const activePage = pages[safeIndex];
  const trim = getTrimSpec(config.trimSize);
  const kdpSummary = getKdpReadinessSummary(project);
  const readiness = getKidsExportReadiness(project);
  const interiorLabel = !readiness.isInteriorComplete
    ? 'Draft interior PDF'
    : kdpSummary.needsPadding ? 'Short-edition interior PDF' : 'Print-ready interior PDF';
  const hasNoPages = pages.length === 0;
  const illustratedCount = pages.filter((p) => Boolean(p.imageBase64)).length;
  const missingCount = pages.length - illustratedCount;

  const showNotice = (message: string, type: 'error' | 'success' = 'success') => {
    setNotification({ message, type });
    setTimeout(() => setNotification(null), 4500);
  };

  useEffect(() => {
    setShowFixCharacter(false);
    setFixInstruction('');
  }, [activePage?.id]);

  useEffect(() => {
    return () => {
      stopAudio();
      cancelBatchRef.current = true;
      releaseWakeLock();
    };
  }, []);

  // Automatically sample each illustrated page's top/bottom artwork palette so text blends seamlessly
  useEffect(() => {
    let cancelled = false;
    const sampleVisiblePages = async () => {
      const updates: Record<string, ImageBandPalette> = {};
      for (const page of pages) {
        if (!page.imageBase64) continue;
        const band: 'top' | 'bottom' =
          page.layout === 'full-bleed-text-top' ? 'top' : 'bottom';
        const cacheKey = `${page.id}:${band}:${page.imageBase64.slice(0, 32)}`;
        if (bandPalettes[cacheKey]) continue;
        const palette = await sampleImageBandPalette(page.imageBase64, band);
        if (cancelled) return;
        updates[cacheKey] = palette;
      }
      if (!cancelled && Object.keys(updates).length > 0) {
        setBandPalettes((prev) => ({ ...prev, ...updates }));
      }
    };
    sampleVisiblePages();
    return () => {
      cancelled = true;
    };
  }, [pages]);

  const requestWakeLock = async () => {
    try {
      if ('wakeLock' in navigator) {
        wakeLockRef.current = await navigator.wakeLock.request('screen');
      }
    } catch {
      // Ignore permission or unsupported errors
    }
  };

  const releaseWakeLock = async () => {
    if (wakeLockRef.current) {
      try {
        await wakeLockRef.current.release();
      } catch {
        // Ignore release errors
      }
      wakeLockRef.current = null;
    }
  };

  const stopAudio = () => {
    playbackRequestId.current += 1;
    setAudioLoading(false);
    if (audioSourceRef.current) {
      try {
        audioSourceRef.current.onended = null;
        audioSourceRef.current.stop();
      } catch {
        // Ignore
      }
      audioSourceRef.current = null;
    }
    setIsPlaying(false);
  };

  const selectPage = (index: number) => {
    stopAudio();
    setSelectedIndex(index);
  };

  const updatePageById = (pageId: string, updates: Partial<PicturePage>) =>
    onPatchPage(pageId, () => updates);

  const generateSingleIllustration = async (
    page: PicturePage,
    tweak?: string
  ): Promise<{ ok: boolean; fatal?: boolean; warning?: string; error?: string }> => {
    updatePageById(page.id, { imageStatus: 'generating', errorMessage: undefined });

    const { referenceImages, referenceLabels, charRefIndexMap } =
      collectOrderedReferencesForPage(page, characterBible, project.sources);

    const prompt = composePageIllustrationPrompt(
      page,
      config,
      characterBible,
      tweak,
      referenceLabels,
      charRefIndexMap
    );

    const MAX_ATTEMPTS = 3;
    let lastError: any = null;

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      try {
        const res = await generateImageWithMeta(prompt, trim.aspectRatio, {
          mode: 'childrens-illustration',
          referenceImages,
          referenceLabels,
        });
        const compressed = await compressImageBase64(res.image, 1800, 0.92);
        onPatchPage(page.id, (latest) => ({
          previousImageBase64: latest.imageBase64 || latest.previousImageBase64,
          imageBase64: compressed,
          imageStatus: 'done',
          errorMessage: undefined,
        }));
        return { ok: true, warning: res.warning };
      } catch (err: any) {
        lastError = err;
        const status = Number(err?.status || 0);
        const isFatal =
          status === 401 ||
          status === 402 ||
          status === 403 ||
          String(err?.message || '').includes('OPENROUTER_API_KEY');
        if (isFatal) {
          updatePageById(page.id, {
            imageStatus: 'error',
            errorMessage: err?.message || 'API authorization or credit error.',
          });
          return {
            ok: false,
            fatal: true,
            error: err?.message || 'API error stopped generation.',
          };
        }
        if (attempt < MAX_ATTEMPTS - 1 && !cancelBatchRef.current) {
          await delay(2000 * Math.pow(2, attempt));
        }
      }
    }

    const msg = lastError?.message || 'Failed to generate illustration.';
    updatePageById(page.id, { imageStatus: 'error', errorMessage: msg });
    return { ok: false, error: msg };
  };

  const handleGenerateAllMissing = async () => {
    if (isBatchGenerating) return;
    const targets = pagesRef.current.filter((p) => !p.imageBase64);
    if (targets.length === 0) {
      showNotice('All pages already have illustrations!');
      return;
    }

    cancelBatchRef.current = false;
    setIsBatchGenerating(true);
    setBatchProgress({ done: 0, total: targets.length });
    await requestWakeLock();

    let completed = 0;
    let shownWarning = false;

    for (const target of targets) {
      if (cancelBatchRef.current) break;
      const latestPage =
        pagesRef.current.find((p) => p.id === target.id) || target;
      const idx = pagesRef.current.findIndex((p) => p.id === target.id);
      if (idx !== -1) setSelectedIndex(idx);

      const result = await generateSingleIllustration(latestPage);
      if (result.warning && !shownWarning) {
        shownWarning = true;
        showNotice(result.warning, 'success');
      }
      if (result.fatal) {
        showNotice(`Batch stopped: ${result.error}`, 'error');
        break;
      }
      if (result.ok) {
        completed += 1;
        setBatchProgress({ done: completed, total: targets.length });
      }
    }

    setIsBatchGenerating(false);
    setBatchProgress(null);
    await releaseWakeLock();

    if (cancelBatchRef.current) {
      showNotice(`Paused after illustrating ${completed} page(s).`);
    } else if (completed > 0) {
      showNotice(`Finished illustrating ${completed} page(s)!`);
    }
  };

  const handleRegenerateActivePage = async () => {
    if (
      !activePage ||
      isBatchGenerating ||
      isFixingCharacter ||
      activePage.imageStatus === 'generating'
    ) {
      return;
    }
    const res = await generateSingleIllustration(activePage, tweakInstruction);
    if (res.ok) {
      setTweakInstruction('');
      showNotice(
        res.warning || `Page ${activePage.pageNumber} artwork updated!`
      );
    } else {
      showNotice(res.error || 'Artwork regeneration failed.', 'error');
    }
  };

  const getLinkedFixCharacters = (page: PicturePage): CharacterBibleEntry[] => {
    const assigned = characterBible.filter((c) => page.characterIds.includes(c.id));
    if (assigned.length > 0) return assigned;
    return characterBible.filter((c) => Boolean(getCharacterSheetImage(c))).slice(0, 4);
  };

  const handleFixCharacter = async () => {
    if (
      !activePage ||
      !activePage.imageBase64 ||
      !fixInstruction.trim() ||
      isBatchGenerating ||
      isFixingCharacter ||
      activePage.imageStatus === 'generating'
    ) {
      return;
    }

    setIsFixingCharacter(true);
    updatePageById(activePage.id, {
      imageStatus: 'generating',
      errorMessage: undefined,
    });

    try {
      const linkedChars = getLinkedFixCharacters(activePage);
      const referenceImages: string[] = [toDataUri(activePage.imageBase64)];
      const referenceLabels: string[] = [
        'Reference 1 = Current book page illustration to edit in place',
      ];

      for (const char of linkedChars) {
        const sheet = getCharacterSheetImage(char);
        if (sheet && referenceImages.length < 6) {
          referenceImages.push(toDataUri(sheet));
          referenceLabels.push(
            `Reference ${referenceImages.length} = ${char.name || 'Character'} turnaround sheet`
          );
        }
      }

      const prompt = composeFixCharacterPrompt(
        activePage,
        config,
        linkedChars,
        fixInstruction.trim()
      );

      const res = await generateImageWithMeta(prompt, trim.aspectRatio, {
        mode: 'fix-character',
        referenceImages,
        referenceLabels,
      });

      const compressed = await compressImageBase64(res.image, 1800, 0.92);
      onPatchPage(activePage.id, (latest) => ({
        previousImageBase64: latest.imageBase64,
        imageBase64: compressed,
        imageStatus: 'done',
        errorMessage: undefined,
      }));
      setFixInstruction('');
      setShowFixCharacter(false);
      showNotice(
        res.warning ||
          `Page ${activePage.pageNumber} character fix applied! Click Revert anytime to undo.`
      );
    } catch (err: any) {
      const msg = err?.message || 'Targeted character fix failed.';
      updatePageById(activePage.id, {
        imageStatus: 'done',
        errorMessage: msg,
      });
      showNotice(msg, 'error');
    } finally {
      setIsFixingCharacter(false);
    }
  };

  const handleRevertActivePage = () => {
    if (!activePage || !activePage.previousImageBase64 || isFixingCharacter) return;
    updatePageById(activePage.id, {
      imageBase64: activePage.previousImageBase64,
      previousImageBase64: undefined,
      errorMessage: undefined,
    });
    showNotice(`Reverted Page ${activePage.pageNumber} artwork to previous version.`);
  };

  const handlePolishStoryText = async () => {
    if (!activePage || !polishInstruction.trim() || isPolishing) return;
    setIsPolishing(true);
    try {
      const refined = await refineChapterText(
        activePage.storyText,
        polishInstruction.trim(),
        undefined,
        {
          mode: 'childrens-page',
          storyStyle: config.storyStyle,
          ageGroup: config.ageGroup,
        }
      );
      if (pagesRef.current.find((page) => page.id === activePage.id)?.storyText !== activePage.storyText) {
        showNotice('This page changed during polishing. Your latest text was kept.', 'error');
        return;
      }
      onPatchPage(activePage.id, (latest) =>
        latest.storyText === activePage.storyText ? { storyText: refined } : {}
      );
      setPolishInstruction('');
      showNotice('Story text polished!');
    } catch (e: any) {
      showNotice(e?.message || 'Could not polish page text.', 'error');
    } finally {
      setIsPolishing(false);
    }
  };

  const playPageAtIndex = async (indexToPlay: number) => {
    const page = pagesRef.current[indexToPlay];
    if (!page || !page.storyText.trim()) {
      setIsPlaying(false);
      return;
    }

    const requestId = ++playbackRequestId.current;
    let ctx = audioContextRef.current;
    if (!ctx) {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      ctx = new AudioCtx();
      audioContextRef.current = ctx;
    }
    if (ctx.state === 'suspended') await ctx.resume();

    const activeVoice = resolveVoice(project.audioVoice);
    const cacheKey = `${page.id}-${activeVoice}-${page.storyText.trim()}`;

    const startBuffer = (buffer: AudioBuffer) => {
      if (!ctx || requestId !== playbackRequestId.current) return;
      if (audioSourceRef.current) {
        try {
          audioSourceRef.current.onended = null;
          audioSourceRef.current.stop();
        } catch {
          // Ignore
        }
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.onended = () => {
        audioSourceRef.current = null;
        if (autoReadRef.current && indexToPlay + 1 < pagesRef.current.length) {
          const nextIdx = indexToPlay + 1;
          setSelectedIndex(nextIdx);
          playPageAtIndex(nextIdx);
        } else {
          setIsPlaying(false);
        }
      };
      audioSourceRef.current = source;
      source.start(0);
      setIsPlaying(true);
    };

    if (kidsAudioCache.has(cacheKey)) {
      startBuffer(kidsAudioCache.get(cacheKey)!);
      return;
    }

    setAudioLoading(true);
    try {
      const audioBase64 = await generateSpeech(
        page.storyText.slice(0, 4000),
        activeVoice
      );
      if (!audioBase64) throw new Error('Audio generation returned empty data.');
      const bytes = decodeBase64Bytes(audioBase64);
      const buffer = await decodeAudioBuffer(bytes, ctx, 24000);
      kidsAudioCache.set(cacheKey, buffer);
      startBuffer(buffer);
    } catch (e: any) {
      if (requestId !== playbackRequestId.current) return;
      setIsPlaying(false);
      showNotice(e?.message || 'Read-aloud playback failed.', 'error');
    } finally {
      if (requestId === playbackRequestId.current) setAudioLoading(false);
    }
  };

  const handleTogglePlayAudio = () => {
    if (isPlaying) {
      stopAudio();
      return;
    }
    playPageAtIndex(safeIndex);
  };

  // --- Export Handlers ---
  const handleExportKdpPdf = async (autoPadTo24: boolean) => {
    setExportingKind('KDP Interior PDF');
    try {
      const { totalPages, driveExport } = await exportKidsBookToKdpPdf(project, {
        autoPadTo24,
        user,
      });
      if (driveExport) onExportSaved?.(driveExport);
      setShowExportModal(false);
      showNotice(
        driveExport
          ? `KDP Interior PDF (${totalPages} pages) downloaded & backed up to Google Drive!`
          : `KDP Interior PDF downloaded (${totalPages} single pages)!`
      );
    } catch (e: any) {
      showNotice(e?.message || 'PDF export failed.', 'error');
    } finally {
      setExportingKind(null);
    }
  };

  const handleExportCoverPng = async () => {
    setExportingKind('Front Cover PNG');
    try {
      const { driveExport } = await exportKidsCoverPng(project, user);
      if (driveExport) onExportSaved?.(driveExport);
      showNotice(
        driveExport
          ? 'High-res Front Cover PNG downloaded & backed up to Google Drive!'
          : 'High-res Front Cover PNG downloaded!'
      );
    } catch (e: any) {
      showNotice(e?.message || 'Cover PNG export failed.', 'error');
    } finally {
      setExportingKind(null);
    }
  };

  const handleExportCoverPdf = async () => {
    setExportingKind('Front Cover PDF');
    try {
      const { driveExport } = await exportKidsCoverPdf(project, user);
      if (driveExport) onExportSaved?.(driveExport);
      showNotice(
        driveExport
          ? 'Print Front Cover PDF downloaded & backed up to Google Drive!'
          : 'Print Front Cover PDF downloaded!'
      );
    } catch (e: any) {
      showNotice(e?.message || 'Cover PDF export failed.', 'error');
    } finally {
      setExportingKind(null);
    }
  };

  const handleExportDocx = async () => {
    setExportingKind('Illustrated DOCX');
    try {
      const { driveExport } = await exportKidsBookToDocx(project, user);
      if (driveExport) onExportSaved?.(driveExport);
      showNotice(
        driveExport
          ? 'Illustrated DOCX downloaded & backed up to Google Drive!'
          : 'Illustrated DOCX downloaded — ready for Word or Reedsy!'
      );
    } catch (e: any) {
      showNotice(e?.message || 'DOCX export failed.', 'error');
    } finally {
      setExportingKind(null);
    }
  };

  const handleExportGoogleDocs = async () => {
    if (!user) {
      showNotice('Please log in to export to Google Docs.', 'error');
      return;
    }
    setExportingKind('Google Docs');
    try {
      const { url, exportRecord } = await exportKidsBookToGoogleDocs(user, project);
      if (exportRecord) onExportSaved?.(exportRecord);
      showNotice('Exported to Google Docs & saved in your Drive folder!');
      if (url && /^https?:\/\//i.test(url)) {
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.target = '_blank';
        anchor.rel = 'noopener noreferrer';
        anchor.click();
      }
    } catch (e: any) {
      showNotice(e?.message || 'Google Docs export failed.', 'error');
    } finally {
      setExportingKind(null);
    }
  };

  // --- Visual Page Renderer (matches exact trim aspect ratio & KDP guides) ---
  const fontClass = getTypographyFontClass(config.typography.fontFamily);

  const KdpOverlay = ({ side }: { side: 'left' | 'right' | 'single' }) => {
    if (!showKdpGuides) return null;
    // Percentage approximations of KDP 0.125" trim cut & 0.5" safe margin relative to trim width
    const trimPct = config.includeBleed ? (0.125 / trim.bleedWidthIn) * 100 : 0;
    const safePct = (0.5 / trim.widthIn) * 100;
    const gutterPct = (0.625 / trim.widthIn) * 100;
    const leftSafe = side === 'right' ? gutterPct : safePct + trimPct;
    const rightSafe = side === 'left' ? gutterPct : safePct + trimPct;
    const verticalSafe = safePct + trimPct;

    return (
      <div className="pointer-events-none absolute inset-0 z-20">
        {config.includeBleed && (
          <div
            className="absolute border border-dashed border-red-500/80"
            style={{
              top: `${trimPct}%`,
              bottom: `${trimPct}%`,
              left: side === 'right' ? 0 : `${trimPct}%`,
              right: side === 'left' ? 0 : `${trimPct}%`,
            }}
          >
            <span className="absolute top-0.5 left-1 text-[9px] font-mono font-bold text-red-600 bg-white/80 px-1 rounded">
              0.125&quot; Trim Cut
            </span>
          </div>
        )}
        <div
          className="absolute border border-dashed border-blue-500/80"
          style={{
            top: `${verticalSafe}%`,
            bottom: `${verticalSafe}%`,
            left: `${leftSafe}%`,
            right: `${rightSafe}%`,
          }}
        >
          <span className="absolute bottom-0.5 right-1 text-[9px] font-mono font-bold text-blue-700 bg-white/80 px-1 rounded">
            KDP Safe Margin / Gutter
          </span>
        </div>
      </div>
    );
  };

  const renderSingleArtworkSurface = (
    page: PicturePage,
    side: 'left' | 'right' | 'single',
    showTextOverlay: boolean
  ) => {
    const isTopText = page.layout === 'full-bleed-text-top';
    const band: 'top' | 'bottom' = isTopText ? 'top' : 'bottom';
    const paletteKey = page.imageBase64
      ? `${page.id}:${band}:${page.imageBase64.slice(0, 32)}`
      : '';
    const sampledPalette: ImageBandPalette =
      (paletteKey && bandPalettes[paletteKey]) || {
        r: 18,
        g: 24,
        b: 38,
        isDark: true,
      };

    const effectiveBackdrop: ChildrensBackdropStyle =
      config.typography.backdropStyle === 'frosted-light'
        ? 'blended'
        : config.typography.backdropStyle;

    // Determine adaptive blended text color, soft glow/shadow, and seamless edge gradient (ZERO boxes!)
    const useLightText =
      effectiveBackdrop === 'dark-scrim' ||
      ((effectiveBackdrop === 'blended' || effectiveBackdrop === 'none') &&
        Boolean(page.imageBase64) &&
        sampledPalette.isDark);

    const textColor = useLightText ? '#fffdf8' : config.typography.textColor;
    const textShadow = useLightText
      ? '0 1px 3px rgba(8,12,24,0.92), 0 2px 12px rgba(8,12,24,0.65)'
      : '0 1px 4px rgba(255,253,248,0.95), 0 0 12px rgba(255,253,248,0.75)';

    const gradientDir = isTopText ? 'to bottom' : 'to top';
    let edgeGradient: string | undefined;
    if (effectiveBackdrop === 'blended' && page.imageBase64) {
      const { r, g, b, isDark } = sampledPalette;
      const peak = isDark ? 0.72 : 0.74;
      const mid = isDark ? 0.38 : 0.4;
      edgeGradient = `linear-gradient(${gradientDir}, rgba(${r},${g},${b},${peak}) 0%, rgba(${r},${g},${b},${mid}) 58%, rgba(${r},${g},${b},0) 100%)`;
    } else if (effectiveBackdrop === 'dark-scrim') {
      edgeGradient = `linear-gradient(${gradientDir}, rgba(10,15,28,0.76) 0%, rgba(10,15,28,0.4) 58%, rgba(10,15,28,0) 100%)`;
    } else if (effectiveBackdrop === 'cream-card') {
      edgeGradient = `linear-gradient(${gradientDir}, rgba(255,251,240,0.86) 0%, rgba(255,251,240,0.5) 62%, rgba(255,251,240,0) 100%)`;
    }

    // Scale text proportionally in 2-page spread view so it stays nestled cleanly near the edge
    const scaledFontSize =
      side === 'single'
        ? Math.max(13, Math.min(24, config.typography.fontSize))
        : Math.max(11, Math.min(18, Math.round(config.typography.fontSize * 0.78)));

    return (
      <div
        className="relative w-full overflow-hidden bg-slate-100 rounded-lg border border-slate-200 shadow-md select-none"
        style={{
          aspectRatio: `${config.includeBleed ? trim.bleedWidthIn : trim.widthIn} / ${
            config.includeBleed ? trim.bleedHeightIn : trim.heightIn
          }`,
        }}
      >
        <KdpOverlay side={side} />

        {page.layout === 'framed-vignette' && showTextOverlay ? (
          <div className="absolute inset-0 bg-[#fffdf7] flex flex-col justify-between p-[8%]">
            <div className="w-full h-[58%] rounded-lg overflow-hidden border border-amber-200/70 bg-white flex items-center justify-center relative">
              {page.imageBase64 ? (
                <img
                  src={toDataUri(page.imageBase64)}
                  alt={`Page ${page.pageNumber}`}
                  className="w-full h-full object-contain"
                />
              ) : (
                <div className="text-center text-slate-400 p-4">
                  <ImageIcon size={28} className="mx-auto mb-1 opacity-50" />
                  <span className="text-xs font-medium">No artwork yet</span>
                </div>
              )}
              {page.imageStatus === 'generating' && (
                <div className="absolute inset-0 bg-white/85 flex flex-col items-center justify-center text-blue-600">
                  <Loader2 size={28} className="animate-spin mb-1" />
                  <span className="text-xs font-bold">Illustrating...</span>
                </div>
              )}
            </div>
            <div className="flex-1 flex items-center justify-center pt-3">
              <p
                className={`${fontClass} text-center whitespace-pre-line leading-relaxed`}
                style={{
                  fontSize: `${Math.max(12, Math.min(24, config.typography.fontSize))}px`,
                  color: config.typography.textColor,
                }}
              >
                {page.storyText}
              </p>
            </div>
          </div>
        ) : (
          <>
            {page.imageBase64 ? (
              <img
                src={toDataUri(page.imageBase64)}
                alt={`Page ${page.pageNumber}`}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center text-slate-400 p-6 text-center bg-gradient-to-br from-slate-50 to-blue-50/40">
                <ImageIcon size={34} className="mb-2 opacity-40" />
                <p className="text-sm text-slate-600">Artwork pending</p>
              </div>
            )}

            {page.imageStatus === 'generating' && (
              <div className="absolute inset-0 bg-white/80 backdrop-blur-xs z-10 flex flex-col items-center justify-center text-blue-600">
                <Loader2 size={32} className="animate-spin mb-2" />
                <span className="text-xs font-bold">Painting Page {page.pageNumber}...</span>
              </div>
            )}

            {showTextOverlay && page.storyText && (
              <div
                className={`pointer-events-none absolute inset-x-0 z-10 ${
                  isTopText
                    ? 'top-0 pt-[6%] pb-10 px-[8%]'
                    : 'bottom-0 pb-[6%] pt-10 px-[8%]'
                }`}
                style={{
                  background: edgeGradient,
                }}
              >
                <p
                  className={`${fontClass} text-center whitespace-pre-line font-medium leading-[1.42] tracking-normal`}
                  style={{
                    fontSize: `${scaledFontSize}px`,
                    color: textColor,
                    textShadow,
                  }}
                >
                  {page.storyText}
                </p>
              </div>
            )}
          </>
        )}
      </div>
    );
  };

  const renderFacingTextPage = (page: PicturePage) => (
    <div
      className="relative w-full overflow-hidden bg-[#fffdf7] rounded-lg border border-slate-200 shadow-md flex flex-col items-center justify-center p-[11%]"
      style={{
        aspectRatio: `${config.includeBleed ? trim.bleedWidthIn : trim.widthIn} / ${
          config.includeBleed ? trim.bleedHeightIn : trim.heightIn
        }`,
      }}
    >
      <KdpOverlay side="left" />
      <p
        className={`${fontClass} text-center whitespace-pre-line leading-relaxed`}
        style={{
          fontSize: `${Math.max(13, Math.min(26, config.typography.fontSize))}px`,
          color: config.typography.textColor,
        }}
      >
        {page.storyText || 'Enter story text below...'}
      </p>
      <span className="absolute bottom-3 text-[10px] font-mono text-slate-400">
        Spread {page.pageNumber}
      </span>
    </div>
  );

  // Determine spread pair for 2-Page Spread View
  const renderPreviewStage = () => {
    if (!activePage) {
      return (
        <div className="py-20 text-center text-slate-400">
          No pages in storyboard yet.
        </div>
      );
    }

    if (viewMode === 'spread') {
      if (activePage.layout === 'facing-text-left-art-right') {
        return (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 max-w-4xl mx-auto bg-slate-200/70 p-2 rounded-2xl shadow-inner">
            {renderFacingTextPage(activePage)}
            {renderSingleArtworkSurface(activePage, 'right', false)}
          </div>
        );
      }

      // For single-page full-bleed / vignette layouts in spread mode, show current pair side-by-side
      const pairStart = safeIndex % 2 === 0 ? safeIndex : safeIndex - 1;
      const leftPage = pages[pairStart];
      const rightPage = pages[pairStart + 1];

      return (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 max-w-4xl mx-auto bg-slate-200/70 p-2 rounded-2xl shadow-inner">
          <div
            role="button"
            tabIndex={0}
            aria-label={`Select page ${leftPage.pageNumber}`}
            aria-pressed={safeIndex === pairStart}
            onClick={() => selectPage(pairStart)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              selectPage(pairStart);
            }}
            className={`cursor-pointer rounded-lg transition-all ${
              safeIndex === pairStart ? 'ring-2 ring-blue-500 ring-offset-2' : 'opacity-90'
            }`}
          >
            {renderSingleArtworkSurface(leftPage, 'left', true)}
          </div>
          {rightPage ? (
            <div
              role="button"
              tabIndex={0}
              aria-label={`Select page ${rightPage.pageNumber}`}
              aria-pressed={safeIndex === pairStart + 1}
              onClick={() => selectPage(pairStart + 1)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                selectPage(pairStart + 1);
              }}
              className={`cursor-pointer rounded-lg transition-all ${
                safeIndex === pairStart + 1
                  ? 'ring-2 ring-blue-500 ring-offset-2'
                  : 'opacity-90'
              }`}
            >
              {renderSingleArtworkSurface(rightPage, 'right', true)}
            </div>
          ) : (
            <div
              className="w-full rounded-lg border border-dashed border-slate-300 bg-[#fffdf7] flex flex-col items-center justify-center text-slate-400 p-6"
              style={{
                aspectRatio: `${trim.widthIn} / ${trim.heightIn}`,
              }}
            >
              <span className="font-serif font-bold text-lg text-slate-500">
                The End
              </span>
              <span className="text-xs mt-1">Closing end page</span>
            </div>
          )}
        </div>
      );
    }

    // Single-Page Focus View
    if (activePage.layout === 'facing-text-left-art-right') {
      return (
        <div className="max-w-lg mx-auto space-y-3">
          {renderSingleArtworkSurface(activePage, 'single', false)}
          <div className="bg-[#fffdf7] border border-amber-200/80 rounded-xl p-5 text-center shadow-xs">
            <div className="text-[10px] font-bold uppercase tracking-widest text-amber-700 mb-2">
              Facing Left Story Page
            </div>
            <p
              className={`${fontClass} whitespace-pre-line leading-relaxed`}
              style={{
                fontSize: `${Math.max(14, Math.min(24, config.typography.fontSize))}px`,
                color: config.typography.textColor,
              }}
            >
              {activePage.storyText}
            </p>
          </div>
        </div>
      );
    }

    return (
      <div className="max-w-lg mx-auto">
        {renderSingleArtworkSurface(activePage, 'single', true)}
      </div>
    );
  };

  const renderPageRail = () => (
    <>
      {/* Mini Cover Card in Sidebar */}
      <div className="p-3 border-b border-slate-100 flex items-center gap-3 bg-white shrink-0">
        <div className="w-12 h-14 rounded-md overflow-hidden bg-slate-100 border border-slate-200 shrink-0 flex items-center justify-center">
          {project.outline?.coverImage ? (
            <img
              src={toDataUri(project.outline.coverImage)}
              alt="Cover"
              className="w-full h-full object-cover"
            />
          ) : (
            <ImageIcon size={16} className="text-slate-300" />
          )}
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold text-slate-700">Front cover</div>
          <button
            type="button"
            onClick={onGenerateCover}
            disabled={isGeneratingCover}
            className="min-h-11 text-sm font-semibold text-blue-800 hover:text-blue-900 flex items-center gap-1.5 disabled:opacity-50"
          >
            {isGeneratingCover ? (
              <Loader2 size={11} className="animate-spin" />
            ) : (
              <RefreshCw size={11} />
            )}
            {isGeneratingCover ? 'Generating cover…' : project.outline?.coverImage ? 'Regenerate cover' : 'Generate cover'}
          </button>
        </div>
      </div>

      {/* Page Thumbnails */}
      <div className="flex-1 min-h-0 overflow-y-auto scroll-touch p-3 space-y-2">
        {pages.map((p, idx) => {
          const isSelected = idx === safeIndex;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                selectPage(idx);
                if (isMobileViewport) setIsSidebarOpen(false);
              }}
              aria-current={isSelected ? 'true' : undefined}
              className={`w-full text-left p-2 rounded-xl border transition-all flex items-center gap-2.5 ${
                isSelected
                  ? 'bg-blue-50 border-blue-300 shadow-xs'
                  : 'bg-white border-slate-100 hover:border-slate-200 hover:bg-slate-50'
              }`}
            >
              <div className="w-12 h-12 rounded-lg overflow-hidden bg-slate-100 border border-slate-200 shrink-0 flex items-center justify-center relative">
                {p.imageBase64 ? (
                  <img
                    src={toDataUri(p.imageBase64)}
                    alt=""
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="text-[11px] font-bold text-slate-400">
                    {p.pageNumber}
                  </span>
                )}
                {p.imageStatus === 'generating' && (
                  <div className="absolute inset-0 bg-white/80 flex items-center justify-center">
                    <Loader2 size={14} className="animate-spin text-blue-600" />
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1">
                  <span
                    className={`text-xs font-bold ${
                      isSelected ? 'text-blue-900' : 'text-slate-700'
                    }`}
                  >
                    {p.layout === 'facing-text-left-art-right'
                      ? `Spread ${p.pageNumber}`
                      : `Page ${p.pageNumber}`}
                  </span>
                  {p.imageStatus === 'error' && (
                    <span className="text-[10px] font-bold text-red-600">
                      Error
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 line-clamp-2 leading-snug mt-0.5">
                  {p.storyText || 'Empty text'}
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </>
  );

  return (
    <>
      {notification && !showExportModal && (
        <Notification
          message={notification.message}
          type={notification.type}
          onClose={() => setNotification(null)}
        />
      )}

      {showMovieStudio && (
        <CartoonMovieStudio
          project={{
            ...project,
            childrensConfig: config,
            picturePages: pages,
          }}
          user={user}
          onExportSaved={onExportSaved}
          onClose={() => setShowMovieStudio(false)}
          onVoiceChange={(nextVoice) => onUpdateProject({ audioVoice: nextVoice })}
        />
      )}

      {exportingKind && !showExportModal && (
        <div className="fixed inset-0 z-[9999] bg-white/90 backdrop-blur-sm flex flex-col items-center justify-center px-6 text-center">
          <Loader2 size={44} className="animate-spin text-blue-600 mb-4" />
          <h2 className="text-2xl font-serif font-bold text-slate-800 mb-1">
            Exporting {exportingKind}
          </h2>
          <p className="text-slate-500 text-sm">
            Formatting artwork, safe margins, and print typography...
          </p>
        </div>
      )}

      {showExportModal && (
        <LibraryDialog title="Export picture book" onClose={() => setShowExportModal(false)}>
          <div className="space-y-4">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
              <p className="font-semibold text-slate-900">
                {readiness.isInteriorComplete ? 'Interior complete' : 'Draft interior'}
              </p>
              <ul className="mt-1 list-inside list-disc space-y-1">
                {hasNoPages && <li>Add story pages before exporting.</li>}
                {readiness.missingArtwork > 0 && (
                  <li>Missing artwork on {readiness.missingArtwork} {readiness.missingArtwork === 1 ? 'page' : 'pages'}.</li>
                )}
                {readiness.missingStoryText > 0 && (
                  <li>Missing story text on {readiness.missingStoryText} {readiness.missingStoryText === 1 ? 'page' : 'pages'}.</li>
                )}
                {!readiness.hasCover && <li>Front cover missing. Generate one to export a cover file.</li>}
                {!hasNoPages && kdpSummary.needsPadding && (
                  <li>The exact-length interior is under 24 pages. A padded PDF is available for KDP paperback.</li>
                )}
              </ul>
            </div>
            {exportingKind && <p role="status" className="text-sm text-slate-700">Exporting {exportingKind}…</p>}
            {notification && (
              <p role={notification.type === 'error' ? 'alert' : 'status'} className="text-sm text-slate-800">
                {notification.message}
              </p>
            )}
            <div className="library-action-list" aria-busy={Boolean(exportingKind)}>
              <LibraryAction icon={<Download size={18} />} onClick={() => handleExportKdpPdf(false)}
                disabled={hasNoPages || Boolean(exportingKind)}
                description={kdpSummary.rawTotalPages + ' pages, ' + (config.includeBleed ? 'with bleed' : 'no bleed')}>
                {interiorLabel}
              </LibraryAction>
              {!hasNoPages && kdpSummary.needsPadding && (
                <LibraryAction icon={<Download size={18} />} onClick={() => handleExportKdpPdf(true)}
                  disabled={Boolean(exportingKind)} description="Adds endpapers to meet the KDP paperback page minimum.">
                  {readiness.isInteriorComplete ? 'Interior PDF with 24 pages' : 'Draft interior PDF with 24 pages'}
                </LibraryAction>
              )}
              <LibraryAction icon={<FileDown size={18} />} onClick={handleExportDocx}
                disabled={hasNoPages || Boolean(exportingKind)} description="Story text and available artwork in Word format.">
                {readiness.isInteriorComplete ? 'Download DOCX' : 'Download draft DOCX'}
              </LibraryAction>
              <LibraryAction icon={<FileText size={18} />} onClick={handleExportGoogleDocs}
                disabled={hasNoPages || !user || Boolean(exportingKind)} description="Story text and illustration briefs in Google Drive.">
                {readiness.missingStoryText > 0 ? 'Export draft to Google Docs' : 'Export to Google Docs'}
              </LibraryAction>
              <LibraryAction icon={<ImageIcon size={18} />} onClick={handleExportCoverPng}
                disabled={!readiness.hasCover || Boolean(exportingKind)}>Front cover PNG</LibraryAction>
              <LibraryAction icon={<FileDown size={18} />} onClick={handleExportCoverPdf}
                disabled={!readiness.hasCover || Boolean(exportingKind)}>Front cover PDF</LibraryAction>
            </div>
          </div>
        </LibraryDialog>
      )}

      {/* Main Studio Shell */}
      <div className="editor-reader flex flex-col md:flex-row relative md:overflow-hidden md:rounded-xl md:border md:border-slate-200">
        {isSidebarOpen && isMobileViewport && (
          <LibraryDialog title="Pages" onClose={() => setIsSidebarOpen(false)}>
            {renderPageRail()}
          </LibraryDialog>
        )}
        {isSidebarOpen && !isMobileViewport && (
          <aside aria-label="Pages" className="flex w-72 shrink-0 flex-col border-r border-slate-200 bg-white">
            <div className="p-3 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">Pages</h2>
              <p className="text-sm text-slate-600">{illustratedCount} of {pages.length} illustrated</p>
            </div>
            {renderPageRail()}
          </aside>
        )}

        {/* Main Studio Workspace */}
        <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-slate-50 md:h-full md:overflow-hidden">
          {/* Studio Top Toolbar */}
          <div className="editor-kids-tools shrink-0 z-20">
            <div className="flex flex-wrap items-center gap-1.5">
              {(!isSidebarOpen || isMobileViewport) && (
                <button
                  type="button"
                  onClick={() => setIsSidebarOpen(true)}
                  className="editor-tool-button"
                  aria-label="Open page rail"
                  aria-haspopup={isMobileViewport ? 'dialog' : undefined}
                  aria-expanded={isSidebarOpen}
                >
                  <Menu size={18} aria-hidden="true" /> <span>Pages</span>
                </button>
              )}

              {/* Spread / Single Toggle */}
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5 border border-slate-200">
                <button
                  type="button"
                  onClick={() => setViewMode('spread')}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold transition-colors ${
                    viewMode === 'spread'
                      ? 'bg-white text-blue-700 shadow-xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                  aria-label="2-page spread view"
                  aria-pressed={viewMode === 'spread'}
                  title="2-Page Spread View"
                >
                  <Columns2 size={14} />
                  <span className="hidden sm:inline">Spread</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('single')}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold transition-colors ${
                    viewMode === 'single'
                      ? 'bg-white text-blue-700 shadow-xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                  aria-label="Single page view"
                  aria-pressed={viewMode === 'single'}
                  title="Single Page View"
                >
                  <BookOpen size={14} />
                  <span className="hidden sm:inline">Single</span>
                </button>
              </div>

              {/* KDP Bleed Guides Toggle */}
              <button
                type="button"
                onClick={() => setShowKdpGuides(!showKdpGuides)}
                className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                  showKdpGuides
                    ? 'bg-red-50 text-red-700 border-red-200'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
                aria-label="KDP bleed and safe-zone guides"
                aria-pressed={showKdpGuides}
                title="Toggle KDP Bleed & Safe-Zone Guides"
              >
                <Ruler size={14} />
                <span className="hidden sm:inline">Guides</span>
              </button>

              {/* Typography Panel Toggle */}
              <button
                type="button"
                onClick={() => setShowTypographyPanel(!showTypographyPanel)}
                className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                  showTypographyPanel
                    ? 'bg-blue-50 text-blue-700 border-blue-200'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
                aria-label="Typography and backdrop settings"
                aria-expanded={showTypographyPanel}
                title="Typography & Backdrop Settings"
              >
                <Type size={14} />
                <span className="hidden sm:inline">Type</span>
              </button>
            </div>

            {/* Right Toolbar Actions: Batch Generate + Export */}
            <div className="flex flex-wrap items-center gap-1.5">
              {isBatchGenerating ? (
                <button
                  type="button"
                  onClick={() => {
                    cancelBatchRef.current = true;
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 text-xs font-bold transition-colors"
                >
                  <Pause size={14} />
                  Pause ({batchProgress?.done ?? 0}/{batchProgress?.total ?? 0})
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleGenerateAllMissing}
                  disabled={missingCount === 0}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold shadow-xs transition-colors disabled:opacity-45"
                  title="Generate all missing illustrations sequentially"
                >
                  <Wand2 size={14} />
                  <span className="hidden sm:inline">
                    {missingCount > 0
                      ? `Illustrate All (${missingCount})`
                      : 'All Pages Illustrated'}
                  </span>
                  <span className="sm:hidden">Art ({missingCount})</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  stopAudio();
                  setShowMovieStudio(true);
                }}
                disabled={pages.length === 0}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 text-xs font-bold shadow-xs transition-colors disabled:opacity-45 whitespace-nowrap shrink-0"
                title="Turn this illustrated book into an animated cartoon video"
              >
                <Film size={14} className="text-blue-600" />
                <span className="hidden sm:inline">Animate Video</span>
                <span className="sm:hidden">Video</span>
              </button>

              <button
                type="button"
                onClick={() => setShowExportModal(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-950 hover:bg-blue-900 text-white text-xs font-bold shadow-xs transition-colors whitespace-nowrap shrink-0"
              >
                <Download size={14} />
                <span>Export</span>
              </button>
            </div>
          </div>

          {/* Collapsible Typography Bar */}
          {showTypographyPanel && (
            <div className="bg-blue-50/60 border-b border-blue-100 px-4 py-3 flex flex-wrap items-center gap-4 text-xs shrink-0">
              <div className="flex items-center gap-1.5">
                <label htmlFor={`${fieldId}-font`} className="font-semibold text-slate-700">Font</label>
                <select
                  id={`${fieldId}-font`}
                  value={config.typography.fontFamily}
                  onChange={(e) =>
                    onUpdateConfig({
                      typography: {
                        ...config.typography,
                        fontFamily: e.target.value as ChildrensFontFamily,
                      },
                    })
                  }
                  className="bg-white border border-slate-200 rounded-md px-2 py-1 font-medium text-slate-700"
                >
                  {CHILDRENS_FONT_OPTIONS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-1.5">
                <label htmlFor={`${fieldId}-font-size`} className="font-semibold text-slate-700">
                  Size ({config.typography.fontSize}px)
                </label>
                <input
                  id={`${fieldId}-font-size`}
                  type="range"
                  min={12}
                  max={24}
                  value={config.typography.fontSize}
                  onChange={(e) =>
                    onUpdateConfig({
                      typography: {
                        ...config.typography,
                        fontSize: Number(e.target.value),
                      },
                    })
                  }
                  className="w-24 accent-blue-600"
                />
              </div>

              <div className="flex items-center gap-1.5">
                <span className="font-bold text-slate-600">Color:</span>
                <input
                  type="color"
                  value={config.typography.textColor}
                  onChange={(e) =>
                    onUpdateConfig({
                      typography: {
                        ...config.typography,
                        textColor: e.target.value,
                      },
                    })
                  }
                  className="w-7 h-7 rounded border border-slate-200 bg-white cursor-pointer"
                />
              </div>

              <div className="flex items-center gap-1.5">
                <label htmlFor={`${fieldId}-blend`} className="font-semibold text-slate-700">Text backdrop</label>
                <select
                  id={`${fieldId}-blend`}
                  value={
                    config.typography.backdropStyle === 'frosted-light'
                      ? 'blended'
                      : config.typography.backdropStyle
                  }
                  onChange={(e) =>
                    onUpdateConfig({
                      typography: {
                        ...config.typography,
                        backdropStyle: e.target.value as ChildrensBackdropStyle,
                      },
                    })
                  }
                  className="bg-white border border-slate-200 rounded-md px-2 py-1 font-medium text-slate-700"
                >
                  <option value="blended">Auto-Blend with Art (No Box)</option>
                  <option value="none">Pure Text (Soft Shadow Only)</option>
                  <option value="dark-scrim">Soft Dark Fade (White Text)</option>
                  <option value="cream-card">Soft Cream Wash</option>
                </select>
              </div>
            </div>
          )}

          {/* Scrollable Preview & Inspector Canvas */}
          <div className="flex-1 min-h-0 md:overflow-y-auto scroll-touch px-4 py-5 sm:px-6 space-y-6 pb-24 pb-safe">
            {/* Book Spread / Single Preview */}
            {activePage && !activePage.imageBase64 && (
              <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2">
                <span className="text-sm text-slate-700">Page {activePage.pageNumber} illustration</span>
                <button type="button" className="editor-tool-button"
                  onClick={() => generateSingleIllustration(activePage)}
                  disabled={isBatchGenerating || activePage.imageStatus === 'generating'}>
                  <Wand2 size={16} aria-hidden="true" /> Illustrate page
                </button>
              </div>
            )}
            {renderPreviewStage()}

            {/* Navigation & Read-Aloud Audio Controls */}
            {activePage && (
              <div className="editor-kids-playback max-w-4xl mx-auto bg-white border border-slate-200 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={safeIndex === 0}
                  onClick={() => {
                    stopAudio();
                    setSelectedIndex((prev) => Math.max(0, prev - 1));
                  }}
                  className="flex items-center gap-1 text-xs sm:text-sm font-bold text-slate-600 hover:text-blue-600 disabled:opacity-30 px-2 py-1.5 rounded-lg hover:bg-slate-50"
                >
                  <ChevronLeft size={16} />
                  Prev
                </button>

                {/* Read-Aloud Player */}
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <select
                    aria-label="Narration voice"
                    value={resolveVoice(project.audioVoice)}
                    onChange={(e) => {
                      stopAudio();
                      onUpdateProject({ audioVoice: e.target.value });
                    }}
                    className="text-xs bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 outline-none text-slate-700 font-medium"
                  >
                    <option value="Kore">Kore (Clear)</option>
                    <option value="Puck">Puck (Upbeat)</option>
                    <option value="Fenrir">Fenrir (Deep)</option>
                    <option value="Charon">Charon (Warm)</option>
                    <option value="Zephyr">Zephyr (Bright)</option>
                    <option value="Aoede">Aoede (Soft)</option>
                  </select>

                  <button
                    type="button"
                    onClick={handleTogglePlayAudio}
                    disabled={audioLoading || !activePage.storyText.trim()}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold transition-all shadow-xs ${
                      isPlaying
                        ? 'bg-red-50 text-red-600 border border-red-200 hover:bg-red-100'
                        : 'bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100'
                    }`}
                  >
                    {audioLoading ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : isPlaying ? (
                      <Square size={12} fill="currentColor" />
                    ) : (
                      <Play size={13} fill="currentColor" />
                    )}
                    {isPlaying ? 'Stop' : 'Read Page'}
                  </button>

                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 cursor-pointer select-none px-2 py-1 rounded-lg hover:bg-slate-50">
                    <input
                      type="checkbox"
                      checked={autoReadBook}
                      onChange={(e) => setAutoReadBook(e.target.checked)}
                      className="rounded accent-blue-600"
                    />
                    <Volume2 size={13} className="text-blue-600" />
                    Auto-Read Book
                  </label>
                </div>

                <button
                  type="button"
                  disabled={safeIndex >= pages.length - 1}
                  onClick={() => {
                    stopAudio();
                    setSelectedIndex((prev) =>
                      Math.min(pages.length - 1, prev + 1)
                    );
                  }}
                  className="flex items-center gap-1 text-xs sm:text-sm font-bold text-slate-600 hover:text-blue-600 disabled:opacity-30 px-2 py-1.5 rounded-lg hover:bg-slate-50"
                >
                  Next
                  <ChevronRight size={16} />
                </button>
              </div>
            )}

            {/* Active Page Inspector & Live Editor */}
            {activePage && (
              <div className="max-w-4xl mx-auto bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                  <div className="flex items-center gap-2">
                    <Sliders size={15} className="text-blue-600" />
                    <h4 className="font-bold text-sm text-slate-900">
                      Edit page {activePage.pageNumber}
                    </h4>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {activePage.imageBase64 && (
                      <button
                        type="button"
                        onClick={() => setShowFixCharacter((prev) => !prev)}
                        disabled={
                          isBatchGenerating ||
                          isFixingCharacter ||
                          activePage.imageStatus === 'generating'
                        }
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors whitespace-nowrap disabled:opacity-45 ${
                          showFixCharacter
                            ? 'bg-blue-950 text-white border-blue-950'
                            : 'bg-white text-slate-800 border-slate-300 hover:border-blue-400 hover:text-blue-700'
                        }`}
                        title="Send this page artwork + linked character turnaround sheet(s) for a targeted character fix"
                      >
                        <UserCheck size={13} />
                        Fix Character
                      </button>
                    )}

                    {activePage.previousImageBase64 && (
                      <button
                        type="button"
                        onClick={handleRevertActivePage}
                        disabled={
                          isBatchGenerating ||
                          isFixingCharacter ||
                          activePage.imageStatus === 'generating'
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 transition-colors whitespace-nowrap disabled:opacity-45"
                        title="Revert to the previous artwork version (1-step undo)"
                      >
                        <RotateCcw size={13} />
                        Revert
                      </button>
                    )}

                    <select
                      aria-label="Page layout"
                      value={activePage.layout}
                      onChange={(e) =>
                        updatePageById(activePage.id, {
                          layout: e.target.value as PicturePageLayout,
                        })
                      }
                      className="max-w-full min-h-11 text-sm font-medium bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-700"
                    >
                      {PICTURE_PAGE_LAYOUTS.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Targeted 1-Click Fix Character Panel */}
                {showFixCharacter && activePage.imageBase64 && (
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                          <UserCheck size={14} className="text-blue-600" />
                          Targeted Character Fix (Image-to-Image)
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Sends this exact page artwork alongside linked turnaround sheet(s) to fix only the character while keeping the scene intact.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowFixCharacter(false)}
                        className="p-1 text-slate-400 hover:text-slate-700 rounded"
                        aria-label="Close character fix box"
                      >
                        <X size={15} />
                      </button>
                    </div>

                    {(() => {
                      const linked = getLinkedFixCharacters(activePage);
                      const withSheets = linked.filter((c) =>
                        Boolean(getCharacterSheetImage(c))
                      );
                      return (
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                          <span className="font-semibold text-slate-700">
                            References sent:
                          </span>
                          <span>Current Page {activePage.pageNumber}</span>
                          {withSheets.map((c) => (
                            <React.Fragment key={c.id}>
                              <span aria-hidden="true">·</span>
                              <span className="font-medium text-blue-700">
                                {c.name || 'Character'} turnaround sheet
                              </span>
                            </React.Fragment>
                          ))}
                          {withSheets.length === 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-amber-700">
                                No turnaround sheet attached (uses Visual DNA text only)
                              </span>
                            </>
                          )}
                        </div>
                      );
                    })()}

                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        aria-label="Character fix instructions"
                        value={fixInstruction}
                        disabled={isFixingCharacter}
                        onChange={(e) => setFixInstruction(e.target.value)}
                        onKeyDown={(e) => {
                          if (
                            e.key === 'Enter' &&
                            !isFixingCharacter &&
                            fixInstruction.trim()
                          ) {
                            e.preventDefault();
                            handleFixCharacter();
                          }
                        }}
                        placeholder="e.g., fix collar color, match left ear patch, make puppy smaller next to girl"
                        className="flex-1 px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-400 outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleFixCharacter}
                        disabled={
                          isFixingCharacter ||
                          isBatchGenerating ||
                          !fixInstruction.trim()
                        }
                        className="px-4 py-2 rounded-lg bg-blue-950 hover:bg-blue-900 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-45 whitespace-nowrap shrink-0"
                      >
                        {isFixingCharacter ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          <UserCheck size={13} />
                        )}
                        {isFixingCharacter ? 'Fixing Character...' : 'Apply Character Fix'}
                      </button>
                    </div>
                  </div>
                )}

                {activePage.errorMessage && (
                  <div className="bg-red-50 border border-red-200 text-red-700 text-xs px-3.5 py-2.5 rounded-lg">
                    Last art error: {activePage.errorMessage}
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                  {/* Story Text + Inline AI Polish */}
                  <div className="space-y-2.5">
                    <label htmlFor={`${fieldId}-story`} className="block text-sm font-semibold text-slate-800">
                      Story text
                    </label>
                    <textarea
                      id={`${fieldId}-story`}
                      value={activePage.storyText}
                      onChange={(e) =>
                        updatePageById(activePage.id, {
                          storyText: e.target.value,
                        })
                      }
                      rows={4}
                      className="w-full p-3 bg-amber-50/40 border border-slate-200 rounded-xl font-serif text-sm text-slate-800 leading-relaxed focus:bg-white focus:ring-2 focus:ring-blue-400 outline-none"
                    />
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        type="text"
                        aria-label="Story polish instructions"
                        value={polishInstruction}
                        onChange={(e) => setPolishInstruction(e.target.value)}
                        placeholder="Polish note: e.g. 'Fix rhyme meter' or 'Make funnier'"
                        className="min-h-11 min-w-0 flex-1 px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg"
                      />
                      <button
                        type="button"
                        onClick={handlePolishStoryText}
                        disabled={isPolishing || !polishInstruction.trim()}
                        className="min-h-11 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50 shrink-0"
                      >
                        {isPolishing ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          <Sparkles size={13} />
                        )}
                        Polish
                      </button>
                    </div>
                  </div>

                  {/* Illustration Prompt + Tweak & Regenerate */}
                  <div className="space-y-2.5">
                    <label htmlFor={`${fieldId}-prompt`} className="block text-sm font-semibold text-slate-800">
                      Illustration prompt
                    </label>
                    <textarea
                      id={`${fieldId}-prompt`}
                      value={activePage.illustrationPrompt}
                      onChange={(e) =>
                        updatePageById(activePage.id, {
                          illustrationPrompt: e.target.value,
                        })
                      }
                      rows={4}
                      className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 leading-relaxed focus:bg-white focus:ring-2 focus:ring-blue-400 outline-none"
                    />
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        type="text"
                        aria-label="Optional art changes"
                        value={tweakInstruction}
                        onChange={(e) => setTweakInstruction(e.target.value)}
                        placeholder="Optional art tweak: e.g. 'Add red scarf, warm sunset sky'"
                        className="min-h-11 min-w-0 flex-1 px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg"
                      />
                      <button
                        type="button"
                        onClick={handleRegenerateActivePage}
                        disabled={
                          isBatchGenerating ||
                          isFixingCharacter ||
                          activePage.imageStatus === 'generating'
                        }
                        className="min-h-11 px-3 py-2 rounded-lg bg-blue-800 hover:bg-blue-900 text-white text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50 shrink-0"
                      >
                        {activePage.imageStatus === 'generating' ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          <RefreshCw size={13} />
                        )}
                        {activePage.imageBase64 ? 'Regenerate Art' : 'Generate Art'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
};
