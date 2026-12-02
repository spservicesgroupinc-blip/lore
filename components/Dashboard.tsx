
import React, { useEffect, useRef, useState } from 'react';
import {
  BookProject,
  CloudExportCategory,
  CloudExportRecord,
  MarketTrendIdea,
  User,
  VaultCharacter,
} from '../types';
import {
  Plus,
  Trash2,
  Download,
  FileDown,
  BookCopy,
  BookOpen,
  Feather,
  Loader2,
  TrendingUp,
  X,
  ExternalLink,
  Lightbulb,
  Cloud,
  LogOut,
  Sliders,
  Sparkles,
  ArrowRight,
  Users,
  BarChart3,
  Palette,
  Upload,
  FileText,
  Film,
  Image as ImageIcon,
  FolderArchive,
  Coins,
  MoreHorizontal,
  Search,
} from 'lucide-react';
import { researchBookTrends, TrendResult } from '../services/ai';
import { CloudService, getUserDefaultAuthorName } from '../services/cloud';
import { ModelPreferencesService } from '../services/models';
import { PricingService, CostSummary } from '../services/pricing';
import { exportBookToDocx } from '../services/docxExporter';
import { exportKidsBookToDocx, getKidsExportReadiness } from '../services/kidsExport';
import { getTrimSpec } from '../services/kidsPresets';
import { getManuscriptExportOutline, getManuscriptReadiness } from '../services/manuscript';
import ReactMarkdown from 'react-markdown';
import { PWAInstallButton } from './PWAInstallButton';
import { CharacterVaultView } from './CharacterVaultView';
import { CharacterBuilderModal } from './CharacterBuilderModal';
import { LibraryAction, LibraryChrome, LibraryDialog } from './LibraryChrome';

interface DashboardProps {
  projects: BookProject[];
  vaultCharacters?: VaultCharacter[];
  cloudExports?: CloudExportRecord[];
  user?: User;
  onCreateProject: () => void;
  onCreateChildrensProject: () => void;
  onOpenAgent?: () => void;
  onCreateFromTrend?: (trend: MarketTrendIdea) => void;
  onImportProject?: (project: BookProject) => void;
  onSelectProject: (project: BookProject) => void;
  onDeleteProject: (id: string, e: React.MouseEvent) => void;
  onCreateSequel?: (project: BookProject) => void;
  onSyncProjects?: (projects: BookProject[]) => void;
  onSyncCharacters?: (characters: VaultCharacter[]) => void;
  onSyncExports?: (exportsList: CloudExportRecord[]) => void;
  onExportSaved?: (record: CloudExportRecord) => void;
  onDeleteExport?: (fileId: string) => void;
  onSaveVaultCharacter?: (character: VaultCharacter) => void;
  onDeleteVaultCharacter?: (id: string) => void;
  onDuplicateVaultCharacter?: (character: VaultCharacter) => void;
  onToggleLockVaultCharacter?: (character: VaultCharacter) => void;
  onLogout?: () => void;
  onOpenModels?: () => void;
  generatingProjectId?: string | null;
}

type LibraryFilter = 'all' | 'standard' | 'childrens' | 'characters' | 'exports';

function getProjectStage(project: BookProject) {
  if (project.bookType === 'childrens') {
    const pageCount = project.picturePages?.length || 0;
    return pageCount ? `${pageCount} ${pageCount === 1 ? 'story page' : 'story pages'}` : 'Character & story setup';
  }
  const chapterCount = project.outline?.chapters.length || 0;
  return chapterCount ? `${chapterCount} ${chapterCount === 1 ? 'chapter' : 'chapters'}` : 'Gathering sources';
}

function getProjectDocxAction(project: BookProject) {
  if (project.bookType === 'childrens') {
    if (!project.picturePages?.length) return null;
    const { isInteriorComplete, missingArtwork, missingStoryText, hasCover } = getKidsExportReadiness(project);
    return {
      draft: !isInteriorComplete,
      description: [
        missingArtwork ? `${missingArtwork} missing illustrations` : '',
        missingStoryText ? `${missingStoryText} pages missing story text` : '',
        hasCover ? '' : 'No front cover',
      ].filter(Boolean).join('. '),
    };
  }
  const readiness = getManuscriptReadiness(project);
  if (!project.outline || !readiness.chapters.length) return null;
  return {
    draft: !readiness.ready,
    description: readiness.ready ? '' : `${readiness.missingCount} unfinished ${readiness.missingCount === 1 ? 'chapter' : 'chapters'}`,
  };
}

export const Dashboard: React.FC<DashboardProps> = ({
  projects,
  vaultCharacters = [],
  cloudExports = [],
  user,
  onCreateProject,
  onCreateChildrensProject,
  onOpenAgent,
  onCreateFromTrend,
  onImportProject,
  onSelectProject,
  onDeleteProject,
  onCreateSequel,
  onSyncProjects,
  onSyncCharacters,
  onSyncExports,
  onExportSaved,
  onDeleteExport,
  onSaveVaultCharacter,
  onDeleteVaultCharacter,
  onDuplicateVaultCharacter,
  onToggleLockVaultCharacter,
  onLogout,
  onOpenModels,
  generatingProjectId,
}) => {
  const [libraryFilter, setLibraryFilter] = useState<LibraryFilter>('all');
  const [query, setQuery] = useState('');
  const [projectActionsId, setProjectActionsId] = useState<string | null>(null);
  const [exportCategoryFilter, setExportCategoryFilter] = useState<'all' | CloudExportCategory>('all');
  const [isCharacterBuilderOpen, setIsCharacterBuilderOpen] = useState(false);
  const [editingCharacter, setEditingCharacter] = useState<VaultCharacter | null>(null);
  const [showTrends, setShowTrends] = useState(false);
  const [trendCategory, setTrendCategory] = useState<'standard' | 'childrens'>('standard');
  const [isResearching, setIsResearching] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isRefreshingExports, setIsRefreshingExports] = useState(false);
  const [trendData, setTrendData] = useState<TrendResult | null>(null);
  const [exportingDocxId, setExportingDocxId] = useState<string | null>(null);
  const [showCreateSheet, setShowCreateSheet] = useState(false);
  const [showMenuSheet, setShowMenuSheet] = useState(false);
  const [costs, setCosts] = useState<CostSummary>({
    sessionCost: 0,
    totalCost: 0,
    totalTokens: 0,
  });
  const [importFeedback, setImportFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);

  const projectActions = projects.find(({ id }) => id === projectActionsId);
  const docxAction = projectActions && getProjectDocxAction(projectActions);

  useEffect(() => {
    const unsubscribe = PricingService.subscribe((summary) => {
      setCosts({ ...summary });
    });
    return unsubscribe;
  }, []);

  const formatUsd = (cost: number) =>
    new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 4,
    }).format(cost);

  const formatTokenCount = (num: number) => {
    if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
    if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`;
    return num.toString();
  };

  const formatFileSize = (bytes?: number) => {
    if (!bytes || bytes <= 0) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const filteredExports = cloudExports.filter((item) =>
    exportCategoryFilter === 'all' ? true : item.category === exportCategoryFilter
  );

  const isSafeHttpUrl = (url: string) => {
    try {
      const parsed = new URL(url);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
      return false;
    }
  };

  const search = query.trim().toLocaleLowerCase();
  const orderedProjects = [...projects].sort((a, b) => b.lastModified - a.lastModified);
  const filteredProjects = orderedProjects.filter((p) => {
    if (search && !`${p.title} ${p.authorName || ''}`.toLocaleLowerCase().includes(search)) return false;
    const isKids = p.bookType === 'childrens';
    if (libraryFilter === 'childrens') return isKids;
    if (libraryFilter === 'standard') return !isKids;
    return true;
  });
  const recentProject = orderedProjects[0];

  const kidsCount = projects.filter((p) => p.bookType === 'childrens').length;
  const standardCount = projects.length - kidsCount;

  const formatDate = (timestamp: number) => {
    return new Date(timestamp).toLocaleDateString('en-US', {
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    });
  };

  const handleDownloadDocx = async (e: React.MouseEvent, project: BookProject) => {
    e.stopPropagation();
    const action = getProjectDocxAction(project);
    if (exportingDocxId || !action) return;
    setExportingDocxId(project.id);
    try {
      let driveExport: CloudExportRecord | null | undefined;
      if (project.bookType === 'childrens') {
        const effectiveKidsProject =
          project.authorName && project.authorName.trim()
            ? project
            : { ...project, authorName: getUserDefaultAuthorName(user) };
        ({ driveExport } = await exportKidsBookToDocx(effectiveKidsProject, user));
      } else if (project.outline) {
        const readiness = getManuscriptReadiness(project);
        ({ driveExport } = await exportBookToDocx(
          getManuscriptExportOutline(project.outline, readiness.ready),
          readiness.chapters,
          project.authorName || getUserDefaultAuthorName(user),
          { user, projectId: project.id }
        ));
      }
      if (driveExport) onExportSaved?.(driveExport);
      setImportFeedback({
        type: 'success',
        message: `${action.draft ? 'Draft DOCX' : 'DOCX'} downloaded.${driveExport ? ' Backed up to Google Drive.' : ''}`,
      });
    } catch (err) {
      console.error('DOCX export failed:', err);
      setImportFeedback({ type: 'error', message: 'Could not download the DOCX. Try again.' });
    } finally {
      setProjectActionsId((current) => current === project.id ? null : current);
      setExportingDocxId(null);
    }
  };

  const handleBackup = (e: React.MouseEvent, project: BookProject) => {
    e.stopPropagation();
    const element = document.createElement('a');
    const file = new Blob([JSON.stringify(project, null, 2)], {
      type: 'application/json',
    });
    element.href = URL.createObjectURL(file);
    element.download = `backup_${project.title.replace(/[^a-z0-9]/gi, '_').toLowerCase()}.json`;
    document.body.appendChild(element);
    element.click();
    document.body.removeChild(element);
  };

  const handleImportJson = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file || !onImportProject) return;
    setImportFeedback(null);
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const parsed = JSON.parse(String(e.target?.result || ''));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || typeof parsed.title !== 'string') {
          setImportFeedback({
            type: 'error',
            message: 'Invalid Lore project backup file. Please select a valid .json export.',
          });
          return;
        }
        onImportProject(parsed as BookProject);
        setImportFeedback({
          type: 'success',
          message: `Imported "${parsed.title}" into your library.`,
        });
      } catch {
        setImportFeedback({
          type: 'error',
          message: 'Could not read backup JSON file. Verify the file is valid JSON.',
        });
      }
    };
    reader.readAsText(file);
    event.target.value = '';
  };

  const handleCloudSync = async () => {
    if (!user || !onSyncProjects || isSyncing || isRefreshingExports) return;
    setIsSyncing(true);
    setImportFeedback(null);
    try {
      // 1. Push & pull all books (standard manuscripts + children's illustrated books)
      for (const p of projects) {
        await CloudService.syncUp(user, p);
      }
      const cloudProjects = await CloudService.syncDown(user);
      onSyncProjects(cloudProjects);

      // 2. Push & pull all Character Vault profiles + turnaround sheets
      for (const c of vaultCharacters) {
        await CloudService.syncCharacterUp(user, c);
      }
      const cloudCharacters = await CloudService.syncCharactersDown(user);
      if (onSyncCharacters && cloudCharacters.length > 0) {
        onSyncCharacters(cloudCharacters);
      }

      // 3. Sync user settings (AI model presets & author default)
      await CloudService.saveUserSettings(user, {
        modelPreferences: ModelPreferencesService.getPreferences(),
        defaultAuthorName: getUserDefaultAuthorName(user),
        updatedAt: Date.now(),
      });

      // 4. Refresh complete list of Drive-backed PDFs, Covers, DOCX, Docs & Videos
      const latestExports = await CloudService.listExports(user);
      onSyncExports?.(latestExports);

      const totalBooks = Math.max(cloudProjects.length, projects.length);
      const totalChars = Math.max(cloudCharacters.length, vaultCharacters.length);
      const totalExports = latestExports.length;

      setImportFeedback({
        type: 'success',
        message: `Workspace synced to Google Drive. ${totalBooks} ${totalBooks === 1 ? 'book' : 'books'}, ${totalChars} ${totalChars === 1 ? 'character' : 'characters'}, and ${totalExports} ${totalExports === 1 ? 'export' : 'exports'}.`,
      });
    } catch (e: any) {
      setImportFeedback({
        type: 'error',
        message: 'Workspace sync could not finish. ' + (e?.message || 'Try again when Google Drive is available.'),
      });
    } finally {
      setIsSyncing(false);
    }
  };

  const handleRefreshExports = async () => {
    if (!user || isSyncing || isRefreshingExports) return;
    setIsRefreshingExports(true);
    setImportFeedback(null);
    try {
      const exports = await CloudService.listExports(user);
      onSyncExports?.(exports);
      setImportFeedback({
        type: 'success',
        message: exports.length ? 'Exports refreshed from Google Drive.' : 'No exports found in Google Drive.',
      });
    } catch {
      setImportFeedback({ type: 'error', message: 'Could not refresh exports. Check your connection and try again.' });
    } finally {
      setIsRefreshingExports(false);
    }
  };

  const handleOpenNewCharacter = () => {
    setEditingCharacter(null);
    setIsCharacterBuilderOpen(true);
  };

  const handleOpenEditCharacter = (character: VaultCharacter) => {
    setEditingCharacter(character);
    setIsCharacterBuilderOpen(true);
  };

  const handleSaveBuiltCharacter = (character: VaultCharacter) => {
    onSaveVaultCharacter?.(character);
    setIsCharacterBuilderOpen(false);
    setEditingCharacter(null);
    setImportFeedback({
      type: 'success',
      message: `Saved "${character.name}" (${character.status === 'locked' ? 'Locked' : 'Draft'}) to your Character Vault.`,
    });
  };

  const handleResearch = async (overrideCategory?: 'standard' | 'childrens') => {
    const cat = overrideCategory || trendCategory;
    setIsResearching(true);
    setTrendData(null);
    try {
      const data = await researchBookTrends(cat);
      setTrendData(data);
    } catch (e) {
      console.error(e);
      setTrendData({
        summary: '',
        trends: [],
        content: 'Unable to retrieve trends at this time. Please try again later.',
        sources: [],
      });
    } finally {
      setIsResearching(false);
    }
  };

  const handleUseTrendIdea = (trend: MarketTrendIdea) => {
    if (!onCreateFromTrend) return;
    setShowTrends(false);
    onCreateFromTrend({
      ...trend,
      category: trend.category || trendCategory,
    });
  };

  const isLibraryTab =
    libraryFilter === 'all' ||
    libraryFilter === 'standard' ||
    libraryFilter === 'childrens';

  return (
    <div className="library-shell">
      <a href="#content" className="lore-skip-link">Skip to library content</a>
      {/* Shared hidden JSON import input (works from both desktop toolbar & mobile sheets) */}
      {onImportProject && (
        <input
          ref={importInputRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={handleImportJson}
        />
      )}

      <LibraryChrome
        section={libraryFilter === 'characters' || libraryFilter === 'exports' ? libraryFilter : 'library'}
        onSelect={(section) => {
          setLibraryFilter(section === 'library' ? 'all' : section);
          window.scrollTo(0, 0);
        }}
        onCreate={() => setShowCreateSheet(true)}
        onCreateNovel={onCreateProject}
        onCreatePicture={onCreateChildrensProject}
        onTools={() => setShowMenuSheet(true)}
        onResearch={() => setShowTrends(true)}
        userName={user?.fullName || user?.penName || user?.username}
      />

      <main className="library-main" id="content">
        <div className="library-page-title">
          <div>
            <h1>{isLibraryTab ? 'Library' : libraryFilter === 'characters' ? 'Character vault' : 'Exports'}</h1>
            {isLibraryTab ? (
              <p>Manuscripts and picture books, side by side.</p>
            ) : libraryFilter === 'characters' ? (
              <p>Reuse characters across your picture books.</p>
            ) : (
              <p>Files backed up to Google Drive.</p>
            )}
          </div>
          {isLibraryTab && onOpenAgent && projects.length > 0 && (
            <button className="library-secondary" type="button" onClick={onOpenAgent}>
              <Sparkles size={17} aria-hidden="true" /> Plan with Lore
            </button>
          )}
          {libraryFilter === 'characters' && (
            <button className="library-primary" type="button" onClick={handleOpenNewCharacter}>
              <Plus size={18} aria-hidden="true" /> New character
            </button>
          )}
          {user && libraryFilter === 'exports' && (
            <button className="library-secondary" type="button" onClick={handleRefreshExports} disabled={isSyncing || isRefreshingExports}>
              {isRefreshingExports ? <Loader2 size={17} className="animate-spin" aria-hidden="true" /> : <Cloud size={18} aria-hidden="true" />}
              {isRefreshingExports ? 'Refreshing…' : 'Refresh exports'}
            </button>
          )}
        </div>

        {isLibraryTab && (projects.length > 0 || libraryFilter !== 'all') && (
          <section className="library-shelf-tools" aria-labelledby="library-shelf-title">
            <div className="library-shelf-heading">
              <h2 id="library-shelf-title">Your shelf</h2>
              <span>{filteredProjects.length} {filteredProjects.length === 1 ? 'book' : 'books'}</span>
            </div>
            <div className="library-shelf-controls">
              <div className="library-filters" role="group" aria-label="Project type">
                {([
                  { id: 'all', name: 'All', count: projects.length },
                  { id: 'standard', name: 'Manuscripts', count: standardCount },
                  { id: 'childrens', name: 'Picture books', count: kidsCount },
                ] as const).map(({ id, name, count }) => (
                  <button type="button" key={id} aria-pressed={libraryFilter === id} onClick={() => setLibraryFilter(id)}>
                    {name}<span>{count}</span>
                  </button>
                ))}
              </div>
              {projects.length > 0 && (
                <div className="library-search">
                  <Search size={17} />
                  <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search projects" aria-label="Search projects" />
                </div>
              )}
            </div>
          </section>
        )}

        {importFeedback && (
          <div
            role={importFeedback.type === 'error' ? 'alert' : 'status'}
            className={`mb-5 px-4 py-3 rounded-xl border text-xs sm:text-sm flex items-center justify-between gap-3 ${
              importFeedback.type === 'error'
                ? 'bg-red-50 border-red-200 text-red-700'
                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
            }`}
          >
            <span className="font-medium">{importFeedback.message}</span>
            <button
              type="button"
              onClick={() => setImportFeedback(null)}
              className="p-1 opacity-70 hover:opacity-100 rounded"
              aria-label="Dismiss notice"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {libraryFilter === 'characters' ? (
          <CharacterVaultView
            characters={vaultCharacters}
            onEdit={handleOpenEditCharacter}
            onDuplicate={(char) => onDuplicateVaultCharacter?.(char)}
            onToggleLock={(char) => onToggleLockVaultCharacter?.(char)}
            onDelete={(id) => onDeleteVaultCharacter?.(id)}
          />
        ) : libraryFilter === 'exports' ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="library-filters" role="group" aria-label="Export type">
                {(
                  [
                    { id: 'all', label: 'All Files' },
                    { id: 'pdf', label: 'PDFs' },
                    { id: 'cover', label: 'Covers' },
                    { id: 'docx', label: 'DOCX' },
                    { id: 'doc', label: 'Google Docs' },
                    { id: 'video', label: 'Videos' },
                  ] as const
                ).map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setExportCategoryFilter(cat.id)}
                    aria-pressed={exportCategoryFilter === cat.id}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredExports.length === 0 ? (
              <div className="text-center py-16 px-4 bg-white rounded-xl border-2 border-dashed border-slate-200 shadow-sm">
                <div className="w-16 h-16 bg-blue-50 rounded-full flex items-center justify-center mx-auto mb-4 text-blue-600">
                  <FolderArchive size={26} />
                </div>
                <h3 className="text-lg font-bold text-slate-900 mb-2">
                  {cloudExports.length ? 'No exports of this type' : 'No backed-up exports'}
                </h3>
                <p className="text-slate-500 text-sm max-w-md mx-auto leading-relaxed">
                  {cloudExports.length ? 'Choose another file type to see more exports.' : 'Files appear here after Lore backs them up to Google Drive.'}
                </p>
              </div>
            ) : (
              <div className="bg-white rounded-xl border border-slate-200 shadow-sm divide-y divide-slate-100 overflow-hidden">
                {filteredExports.map((item) => {
                  const IconComponent =
                    item.category === 'video'
                      ? Film
                      : item.category === 'cover'
                        ? ImageIcon
                        : item.category === 'docx'
                          ? FileDown
                          : FileText;
                  const typeLabel =
                    item.category === 'pdf'
                      ? 'PDF'
                      : item.category === 'cover'
                        ? 'Cover'
                        : item.category === 'docx'
                          ? 'DOCX'
                          : item.category === 'doc'
                            ? 'Google Doc'
                            : item.category === 'video'
                              ? 'Video'
                              : 'File';

                  return (
                    <div
                      key={item.id}
                      className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-lg bg-blue-50 text-blue-700 border border-blue-100 flex items-center justify-center shrink-0">
                          <IconComponent size={18} />
                        </div>
                        <div className="min-w-0">
                          <div className="font-semibold text-sm text-slate-900 break-words">
                            {item.fileName}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-0.5">
                            <span className="font-semibold text-slate-700">
                              {typeLabel}
                            </span>
                            {item.projectTitle && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="truncate max-w-[240px]">
                                  {item.projectTitle}
                                </span>
                              </>
                            )}
                            {item.sizeBytes ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="tabular-nums">
                                  {formatFileSize(item.sizeBytes)}
                                </span>
                              </>
                            ) : null}
                            {item.updatedAt ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{formatDate(item.updatedAt)}</span>
                              </>
                            ) : null}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                        {isSafeHttpUrl(item.url) && (
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="library-secondary"
                          >
                            <ExternalLink size={13} />
                            Open in Drive
                          </a>
                        )}
                        {onDeleteExport && (
                          <button
                            type="button"
                            onClick={() => onDeleteExport(item.id)}
                            className="lore-icon-button hover:text-red-600 hover:bg-red-50"
                            title="Remove from Google Drive"
                            aria-label={`Remove ${item.fileName} from Google Drive`}
                          >
                            <Trash2 size={15} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : projects.length === 0 && !search && libraryFilter === 'all' ? (
          <section className="library-welcome" aria-labelledby="library-welcome-title">
            <div className="library-welcome-head">
              <span className="lore-kicker"><Feather size={13} aria-hidden="true" /> Two crafts, one studio</span>
              <h2 id="library-welcome-title">Your shelf is waiting.</h2>
              <p>Lore writes both kinds of books — chapter-by-chapter manuscripts and illustrated picture books — from first note to print-ready file.</p>
            </div>
            <div className="library-format-grid">
              <button type="button" className="library-format-card is-novel" onClick={onCreateProject}>
                <span className="library-format-art" aria-hidden="true"><Feather size={20} /></span>
                <span className="library-format-copy">
                  <strong>Write a manuscript</strong>
                  <small>Outline guided by your notes, then draft chapters in a full manuscript editor.</small>
                </span>
                <span className="library-format-meta">Novels · Memoir · Nonfiction</span>
                <ArrowRight size={18} className="library-format-arrow" aria-hidden="true" />
              </button>
              <button type="button" className="library-format-card is-picture" onClick={onCreateChildrensProject}>
                <span className="library-format-art" aria-hidden="true"><Palette size={20} /></span>
                <span className="library-format-copy">
                  <strong>Make a picture book</strong>
                  <small>Storyboard for ages 0–8, illustrated characters, cover art and KDP-ready exports.</small>
                </span>
                <span className="library-format-meta">Ages 0–8 · Rhyme or prose</span>
                <ArrowRight size={18} className="library-format-arrow" aria-hidden="true" />
              </button>
            </div>
            <div className="library-welcome-extras">
              {onOpenAgent && (
                <button type="button" className="library-secondary" onClick={onOpenAgent}>
                  <Sparkles size={16} aria-hidden="true" /> Plan with Lore
                </button>
              )}
              <button type="button" className="library-secondary" onClick={() => setLibraryFilter('characters')}>
                <Users size={16} aria-hidden="true" /> Character vault
              </button>
              {onImportProject && (
                <button type="button" className="library-secondary" onClick={() => importInputRef.current?.click()}>
                  <Upload size={16} aria-hidden="true" /> Restore a backup
                </button>
              )}
            </div>
          </section>
        ) : filteredProjects.length === 0 ? (
          <div className="library-empty">
            <span className="library-empty-icon" aria-hidden="true">{search ? <Search size={23} /> : libraryFilter === 'childrens' ? <Palette size={24} /> : libraryFilter === 'standard' ? <Feather size={24} /> : <BookOpen size={24} />}</span>
            <div>
              <h2>{search ? 'No matching books' : libraryFilter === 'childrens' ? 'No picture books yet' : libraryFilter === 'standard' ? 'No manuscripts yet' : 'Your shelf is empty'}</h2>
              <p>{search ? 'Try a title or author name.' : libraryFilter === 'childrens' ? 'Start a picture book and build its storyboard.' : libraryFilter === 'standard' ? 'Start a manuscript and draft its outline.' : 'Start a manuscript or a picture book.'}</p>
            </div>
            {search && <button className="library-secondary" type="button" onClick={() => setQuery('')}>Clear search</button>}
          </div>
        ) : (
          <div className="library-project-list">
            {filteredProjects.map((project) => {
              const isGenerating = generatingProjectId === project.id;
              const isKids = project.bookType === 'childrens';
              const pages = project.picturePages || [];
              const illustrated = pages.filter((page) => Boolean(page.imageBase64)).length;
              const trim = isKids ? getTrimSpec(project.childrensConfig?.trimSize) : null;
              const cover = project.outline?.coverImage;
              const canContinue = project.id === recentProject?.id && libraryFilter === 'all' && !search;

              return (
                <article key={project.id} className={`library-project ${isKids ? 'is-kids' : 'is-novel'}`}>
                  <button type="button" className="library-project-open" onClick={() => onSelectProject(project)} aria-label={`${canContinue ? 'Continue' : 'Open'} ${project.title}`}>
                    <span className={`library-cover ${isKids ? 'library-cover-picture' : ''}`} aria-hidden="true">
                      {cover
                        ? <img alt="" loading="lazy" src={cover.startsWith('data:image/') ? cover : `data:image/jpeg;base64,${cover}`} />
                        : <><span>{isKids ? <Palette size={17} /> : <Feather size={17} />}</span><i /></>}
                    </span>
                    <span className="library-project-text">
                      <span className="library-project-type">
                        {isKids ? 'Picture book' : 'Manuscript'}
                        {project.seriesId && ` · ${project.seriesIndex ? `Vol. ${project.seriesIndex}` : 'Series'}`}
                      </span>
                      <span className="library-project-title">{project.title}</span>
                      <span className="library-project-progress">
                        {isGenerating ? <><Loader2 size={13} className="animate-spin" /> Writing chapters…</> : getProjectStage(project)}
                      </span>
                      {isKids && pages.length > 0 && (
                        <span className="library-meter" aria-hidden="true">
                          <i style={{ width: `${Math.round((illustrated / pages.length) * 100)}%` }} />
                        </span>
                      )}
                      {trim && (
                        <span className="library-project-meta">
                          {trim.shortLabel} · Ages {project.childrensConfig?.ageGroup || '3-5'}
                          {pages.length > 0 && ` · ${illustrated}/${pages.length} illustrated`}
                        </span>
                      )}
                    </span>
                    <span className="library-project-date">{formatDate(project.lastModified)}</span>
                    {canContinue && <span className="library-row-continue" aria-hidden="true">Continue <ArrowRight size={15} /></span>}
                  </button>
                  <button type="button" className="lore-icon-button library-project-menu" aria-label={`Actions for ${project.title}`} onClick={() => setProjectActionsId(project.id)}>
                    <MoreHorizontal size={21} />
                  </button>
                </article>
              );
            })}
          </div>
        )}
      </main>

      {showCreateSheet && (
        <LibraryDialog title="Start something new" onClose={() => setShowCreateSheet(false)}>
          <p className="library-dialog-intro">Pick a format, or let Lore interview you first.</p>
          <div className="library-create-grid">
            <button type="button" className="library-create-card is-novel" onClick={() => { setShowCreateSheet(false); onCreateProject(); }}>
              <span className="library-create-icon" aria-hidden="true"><Feather size={19} /></span>
              <strong>Novel or manuscript</strong>
              <small>Guided outline, then prose chapters in a full manuscript editor.</small>
              <em>Start manuscript <ArrowRight size={14} aria-hidden="true" /></em>
            </button>
            <button type="button" className="library-create-card is-picture" onClick={() => { setShowCreateSheet(false); onCreateChildrensProject(); }}>
              <span className="library-create-icon" aria-hidden="true"><Palette size={19} /></span>
              <strong>Picture book</strong>
              <small>Storyboard, illustrated characters and cover art for ages 0–8.</small>
              <em>Start picture book <ArrowRight size={14} aria-hidden="true" /></em>
            </button>
          </div>
          <div className="library-action-list">
            {onOpenAgent && (
              <LibraryAction icon={<Sparkles size={20} />} description="Chat with an agent that interviews you, plans the book, then writes it" onClick={() => { setShowCreateSheet(false); onOpenAgent(); }}>
                Plan with Lore
              </LibraryAction>
            )}
            <LibraryAction icon={<Users size={20} />} description="Create a reusable character with a consistent visual identity" onClick={() => { setShowCreateSheet(false); setLibraryFilter('characters'); handleOpenNewCharacter(); }}>
              Vault character
            </LibraryAction>
          </div>
          {onImportProject && (
            <div className="library-dialog-secondary">
              <button type="button" className="library-secondary" onClick={() => { setShowCreateSheet(false); importInputRef.current?.click(); }}>
                <Upload size={17} /> Restore from JSON backup
              </button>
            </div>
          )}
        </LibraryDialog>
      )}

      {showMenuSheet && (
        <LibraryDialog title="Account & tools" onClose={() => setShowMenuSheet(false)}>
          {user && (
            <div className="library-settings-profile">
              <strong>{user.fullName || user.penName || user.username}</strong>
              <span>@{user.username}{user.penName && user.penName !== user.fullName ? ` · Pen name: ${user.penName}` : ''}</span>
            </div>
          )}
          <div className="library-action-list">
            <PWAInstallButton variant="menu-row" onActionComplete={() => setShowMenuSheet(false)} />
            {user && (
              <LibraryAction icon={<Cloud size={20} />} description="Books, characters, exports, and settings in Google Drive" disabled={isSyncing || isRefreshingExports} onClick={() => { setShowMenuSheet(false); void handleCloudSync(); }}>
                {isSyncing ? 'Syncing…' : 'Sync workspace'}
              </LibraryAction>
            )}
            {onOpenModels && (
              <LibraryAction icon={<Sliders size={20} />} description="Writing, image and editing models" onClick={onOpenModels}>
                AI model presets
              </LibraryAction>
            )}
            <LibraryAction icon={<TrendingUp size={20} />} description="Find e-book and picture-book ideas" onClick={() => setShowTrends(true)}>
              Market research
            </LibraryAction>
            {onImportProject && (
              <LibraryAction icon={<Upload size={20} />} onClick={() => { setShowMenuSheet(false); importInputRef.current?.click(); }}>
                Import a JSON backup
              </LibraryAction>
            )}
            <div className="library-usage">
              <Coins size={18} />
              <div><strong>AI usage</strong><span>Session {formatUsd(costs.sessionCost)} · Total {formatUsd(costs.totalCost)} · {formatTokenCount(costs.totalTokens)} tokens</span></div>
            </div>
            {user && onLogout && (
              <LibraryAction danger icon={<LogOut size={20} />} onClick={() => { setShowMenuSheet(false); onLogout(); }}>
                Sign out
              </LibraryAction>
            )}
          </div>
        </LibraryDialog>
      )}

      {projectActions && (
        <LibraryDialog title={projectActions.title} onClose={() => setProjectActionsId(null)}>
          <div className="library-action-list">
            <LibraryAction icon={<BookOpen size={20} />} onClick={() => { setProjectActionsId(null); onSelectProject(projectActions); }}>Open project</LibraryAction>
            {docxAction && (
              <LibraryAction icon={exportingDocxId === projectActions.id ? <Loader2 size={20} className="animate-spin" /> : <FileDown size={20} />} description={docxAction.description} onClick={(event) => void handleDownloadDocx(event, projectActions)} disabled={Boolean(exportingDocxId)}>
                {exportingDocxId === projectActions.id ? 'Preparing DOCX…' : docxAction.draft ? 'Download draft DOCX' : 'Download DOCX'}
              </LibraryAction>
            )}
            {onCreateSequel && (projectActions.outline || (projectActions.bookType === 'childrens' && projectActions.picturePages?.length)) && (
              <LibraryAction icon={<BookCopy size={20} />} onClick={() => { setProjectActionsId(null); onCreateSequel(projectActions); }}>Create sequel</LibraryAction>
            )}
            <LibraryAction icon={<Download size={20} />} onClick={(event) => { handleBackup(event, projectActions); setProjectActionsId(null); }}>Download JSON backup</LibraryAction>
            <LibraryAction danger icon={<Trash2 size={20} />} onClick={(event) => { onDeleteProject(projectActions.id, event); setProjectActionsId(null); }}>Delete project</LibraryAction>
          </div>
        </LibraryDialog>
      )}

      {/* Market Trends Modal */}
      {showTrends && (
        <LibraryDialog title="Market research" onClose={() => setShowTrends(false)} wide>
          <div className="library-filters" role="group" aria-label="Research category">
            <button type="button" aria-pressed={trendCategory === 'standard'} disabled={isResearching} onClick={() => { setTrendCategory('standard'); setTrendData(null); }}>
              Standard books
            </button>
            <button type="button" aria-pressed={trendCategory === 'childrens'} disabled={isResearching} onClick={() => { setTrendCategory('childrens'); setTrendData(null); }}>
              <Palette size={14} /> Children&apos;s books (KDP)
            </button>
          </div>
          <div className="library-market-body">
              {!trendData && !isResearching && (
                <div className="flex flex-col items-center justify-center h-full text-center space-y-6">
                  <div
                    className={`w-20 h-20 rounded-full flex items-center justify-center ${
                      trendCategory === 'childrens'
                        ? 'bg-amber-100 text-amber-600'
                        : 'bg-blue-100 text-blue-600'
                    }`}
                  >
                    {trendCategory === 'childrens' ? (
                      <Palette size={38} />
                    ) : (
                      <TrendingUp size={40} />
                    )}
                  </div>
                  <div className="max-w-md">
                    <h3 className="text-xl font-bold text-slate-900 mb-2">
                      {trendCategory === 'childrens'
                        ? "Discover Trending Children's Book Niches"
                        : 'Discover Your Next Bestseller'}
                    </h3>
                    <p className="text-slate-500 mb-8 text-sm sm:text-base">
                      {trendCategory === 'childrens'
                        ? 'Research live Amazon KDP picture book demand, age bands, trim sizes, art styles, and rhyming vs. prose hooks.'
                        : 'Our AI will scour the web for real-time data on gross sales, trending tropes, and rising niches to help you find a profitable story idea.'}
                    </p>
                    <button
                      onClick={() => handleResearch(trendCategory)}
                      className="bg-blue-600 hover:bg-blue-500 text-white px-8 py-4 rounded-xl font-bold text-lg shadow-xl shadow-blue-600/20 hover:scale-105 transition-all flex items-center gap-3 mx-auto"
                    >
                      <Lightbulb size={20} />
                      {trendCategory === 'childrens'
                        ? "Analyze Children's KDP Trends"
                        : 'Analyze Market Trends'}
                    </button>
                  </div>
                </div>
              )}

              {isResearching && (
                <div className="flex flex-col items-center justify-center h-full text-center space-y-6 animate-pulse">
                  <Loader2 size={48} className="animate-spin text-blue-600" />
                  <h3 className="text-xl font-bold text-slate-700">
                    {trendCategory === 'childrens'
                      ? "Scanning Children's KDP Niches..."
                      : 'Analyzing Global Sales Data...'}
                  </h3>
                </div>
              )}

              {trendData && (
                <div className="animate-in fade-in slide-in-from-bottom-4 space-y-6">
                  {trendData.trends && trendData.trends.length > 0 ? (
                    <>
                      {trendData.summary && (
                        <div className="bg-blue-50 border border-blue-100 rounded-xl p-5 text-slate-700 text-sm leading-relaxed">
                          <div className="text-xs font-bold uppercase tracking-wider text-blue-700 mb-1">
                            Market Overview
                          </div>
                          {trendData.summary}
                        </div>
                      )}

                      <div className="space-y-5">
                        {trendData.trends.map((trend, idx) => (
                          <div
                            key={`${trend.genre}-${idx}`}
                            className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden hover:border-blue-200 hover:shadow-md transition-all"
                          >
                            <div className="p-6">
                              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 mb-4">
                                <div className="flex items-start gap-3">
                                  <span className="shrink-0 w-7 h-7 rounded-lg bg-blue-950 text-white font-bold text-xs flex items-center justify-center mt-0.5">
                                    #{idx + 1}
                                  </span>
                                  <div>
                                    <h3 className="font-serif font-bold text-lg text-slate-900 leading-snug">
                                      {trend.genre}
                                    </h3>
                                    <div className="flex flex-wrap items-center gap-2 mt-1.5 text-xs text-slate-500">
                                      {trend.salesPotential && (
                                        <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                                          <BarChart3 size={13} />
                                          {trend.salesPotential}
                                        </span>
                                      )}
                                      {trend.ageGroup && (
                                        <span className="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 font-bold text-[11px]">
                                          Ages {trend.ageGroup}
                                        </span>
                                      )}
                                      {trend.trimSize && (
                                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold text-[11px]">
                                          {trend.trimSize}
                                        </span>
                                      )}
                                      {trend.artStylePreset && (
                                        <span className="px-2 py-0.5 rounded bg-purple-50 text-purple-700 font-semibold text-[11px] capitalize">
                                          {trend.artStylePreset.replace('-', ' ')}
                                        </span>
                                      )}
                                      {trend.storyStyle && (
                                        <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-semibold text-[11px] capitalize">
                                          {trend.storyStyle}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </div>

                                {onCreateFromTrend && (
                                  <button
                                    onClick={() => handleUseTrendIdea(trend)}
                                    className="shrink-0 bg-blue-600 hover:bg-blue-500 text-white px-4 py-2.5 rounded-lg font-bold text-xs flex items-center justify-center gap-2 shadow-sm hover:shadow-md transition-all cursor-pointer"
                                  >
                                    <Sparkles size={14} />
                                    Use This Book Idea
                                    <ArrowRight size={14} />
                                  </button>
                                )}
                              </div>

                              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm text-slate-600 mb-5">
                                {trend.whyTrending && (
                                  <div className="bg-slate-50 rounded-lg p-3.5 border border-slate-100">
                                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1 flex items-center gap-1.5">
                                      <TrendingUp size={12} className="text-blue-500" />
                                      Why It&apos;s Trending
                                    </div>
                                    <p className="leading-relaxed text-slate-700 text-xs sm:text-sm">
                                      {trend.whyTrending}
                                    </p>
                                  </div>
                                )}
                                {trend.targetAudience && (
                                  <div className="bg-slate-50 rounded-lg p-3.5 border border-slate-100">
                                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1 flex items-center gap-1.5">
                                      <Users size={12} className="text-blue-500" />
                                      Target Audience
                                    </div>
                                    <p className="leading-relaxed text-slate-700 text-xs sm:text-sm">
                                      {trend.targetAudience}
                                    </p>
                                  </div>
                                )}
                              </div>

                              <div className="bg-amber-50/70 border border-amber-100 rounded-lg p-4">
                                <div className="flex items-center justify-between gap-2 mb-1.5">
                                  <span className="text-[11px] font-bold uppercase tracking-wider text-amber-800 flex items-center gap-1.5">
                                    <Lightbulb size={12} />
                                    Suggested Book Concept
                                  </span>
                                  {trend.recommendedStyle && (
                                    <span className="text-[11px] font-medium text-amber-700 capitalize">
                                      Style: {trend.storyStyle || trend.recommendedStyle}
                                    </span>
                                  )}
                                </div>
                                <div className="font-serif font-bold text-slate-900 text-base mb-1">
                                  {trend.bookTitle}
                                </div>
                                <p className="text-sm text-slate-700 leading-relaxed">
                                  {trend.bookIdeaPrompt}
                                </p>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : (
                    <div className="prose prose-slate max-w-none prose-headings:font-serif prose-headings:text-blue-900 prose-a:text-blue-600">
                      <ReactMarkdown>{trendData.content}</ReactMarkdown>
                    </div>
                  )}

                  {trendData.sources.filter((s) => isSafeHttpUrl(s.uri)).length > 0 && (
                    <div className="mt-8 pt-6 border-t border-slate-200">
                      <h4 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-4">
                        Sources &amp; References
                      </h4>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {trendData.sources
                          .filter((s) => isSafeHttpUrl(s.uri))
                          .map((source, idx) => (
                            <a
                              key={idx}
                              href={source.uri}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex items-center gap-2 p-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-600 hover:text-blue-600 hover:border-blue-300 transition-all group"
                            >
                              <ExternalLink
                                size={14}
                                className="shrink-0 group-hover:text-blue-500"
                              />
                              <span className="truncate">{source.title}</span>
                            </a>
                          ))}
                      </div>
                    </div>
                  )}

                  <div className="mt-8 flex justify-center">
                    <button
                      onClick={() => handleResearch(trendCategory)}
                      className="text-blue-600 hover:text-blue-800 font-bold text-sm flex items-center gap-2 bg-blue-50 hover:bg-blue-100 px-4 py-2 rounded-lg transition-colors"
                    >
                      <TrendingUp size={14} /> Refresh Analysis
                    </button>
                  </div>
                </div>
              )}
          </div>
        </LibraryDialog>
      )}

      {/* Character Vault Builder Modal */}
      {isCharacterBuilderOpen && (
        <CharacterBuilderModal
          initialCharacter={editingCharacter}
          onSave={handleSaveBuiltCharacter}
          onClose={() => {
            setIsCharacterBuilderOpen(false);
            setEditingCharacter(null);
          }}
        />
      )}
    </div>
  );
};
