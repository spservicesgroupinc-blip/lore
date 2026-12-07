
import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  BookProject,
  AppView,
  Source,
  SourceType,
  WritingStyle,
  ChapterContent,
  CloudExportRecord,
  User,
  MarketTrendIdea,
  VaultCharacter,
  BookAgentPlan,
  AgentBuildProgress,
  AgentBuildResult,
  PicturePage,
} from './types';
import { Dashboard, type LibraryPosition } from './components/Dashboard';
import { BookExportSheet, type DownloadProof } from './components/BookExportSheet';
import { CartoonMovieStudio } from './components/CartoonMovieStudio';
import { ManuscriptReelStudio } from './components/ManuscriptReelStudio';
import { isPhoneLayout, usePhoneLayout, usePhoneViewport } from './hooks/usePhoneLayout';
import { cancelTopDialog } from './hooks/useModalDialog';
import { ProjectEditor } from './components/ProjectEditor';
import { PictureBookCreation } from './components/PictureBookCreation';
import { PictureBookBuildProgress } from './components/PictureBookBuildProgress';
import { PictureBookReader } from './components/PictureBookReader';
import { KidsProjectEditor } from './components/KidsProjectEditor';
import { AuthScreen } from './components/AuthScreen';
import { BookAgentChat } from './components/BookAgentChat';
import { generateChildrensStoryboard, generateOutline, shouldPauseAiBatch, writeChapter } from './services/ai';
import { StorageService, getUserStorageKey } from './services/storage';
import { BACKEND_URL, CloudService, getUserDefaultAuthorName } from './services/cloud';
import { ModelPreferencesService } from './services/models';
import { createDefaultChildrensConfig } from './services/kidsPresets';
import { getManuscriptChapters, getManuscriptReadiness, hasUsableChapterText, readSavedManuscriptDirection } from './services/manuscript';
import { Loader2, Play, X } from 'lucide-react';
import { usePictureBookBuilds } from './hooks/usePictureBookBuilds';
import { canPreviewPictureBook, isPictureBookBuilding, preparePictureBookRetry } from './services/pictureBookBuild';
import { ModelSelectorModal } from './components/ModelSelectorModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { AppUpdateNotice } from './components/AppUpdateNotice';
import { useConfirmation } from './components/ActionConfirmation';

type DriveRemoval = {
  id: string;
  label: string;
  kind: 'book' | 'character' | 'export';
};

type DriveRemovalNotice = DriveRemoval & { status: 'pending' | 'error' | 'success' };

const removeFromDrive = {
  book: CloudService.deleteProject,
  character: CloudService.deleteCharacter,
  export: CloudService.deleteExport,
};

function driveRemovalKey({ kind, id }: Pick<DriveRemoval, 'kind' | 'id'>) {
  return kind + ':' + id;
}

function driveWriteKey(owner: User, itemKey: string) {
  return getUserStorageKey(owner) + ':' + itemKey;
}

function driveRemovalMessage({ label, kind, status }: DriveRemovalNotice) {
  if (status === 'pending') return 'Moving "' + label + '" to Google Drive Trash...';
  if (status === 'success') {
    return kind === 'export'
      ? 'Moved "' + label + '" to Google Drive Trash.'
      : 'Finished Drive backup removal for "' + label + '".';
  }
  return 'Couldn\'t move "' + label + '" to Google Drive Trash. ' +
    (kind === 'export' ? 'The export is still in your list.' : 'The item was removed from this device.');
}

const App: React.FC = () => {
  usePhoneViewport();
  const phone = usePhoneLayout();
  const confirm = useConfirmation();
  const mobileLibraryPosition = useRef<LibraryPosition | null>(null);
  const phoneChapterPositions = useRef(new Map<string, number>());
  const phonePagePositions = useRef(new Map<string, string>());
  const pictureCreationBack = useRef<(() => boolean) | null>(null);
  const leavingForLibrary = useRef(false);
  const [view, setView] = useState<AppView>(AppView.AUTH);
  const [projects, setProjects] = useState<BookProject[]>([]);
  const [vaultCharacters, setVaultCharacters] = useState<VaultCharacter[]>([]);
  const [cloudExports, setCloudExports] = useState<CloudExportRecord[]>([]);
  const [driveRemovalNotices, setDriveRemovalNotices] = useState<DriveRemovalNotice[]>([]);
  const pendingDriveRemovals = useRef(new Set<string>());
  const removedDriveKeys = useRef(new Set<string>());
  const activeDriveWrites = useRef(new Map<string, Set<Promise<void>>>());
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  const [user, setUser] = useState<User | undefined>(undefined);
  
  // Background Generation State
  const [generatingProjectId, setGeneratingProjectId] = useState<string | null>(null);
  const generationRef = useRef(false);
  const manuscriptNavigationRef = useRef<((proceed: () => void, stay?: () => void) => void) | null>(null);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);

  // Sync State
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  // Tracks which account's library is currently loaded in React state so
  // local/cloud persistence can NEVER write one user's books into another user's store.
  const loadedUserKeyRef = useRef<string | null>(null);
  const projectsRef = useRef<BookProject[]>(projects);
  projectsRef.current = projects;
  const userRef = useRef<User | undefined>(user);
  userRef.current = user;
  const dirtyProjectIdsRef = useRef<Set<string>>(new Set());
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressSettingsSyncRef = useRef<boolean>(false);
  const settingsSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Model Selector Modal State
  const [isModelModalOpen, setIsModelModalOpen] = useState(false);

  // Focused task state (hides bottom nav during editors, dialogs, etc.)
  const [isFocusedTask, setIsFocusedTask] = useState(false);

  // Conversational book agent
  const [isAgentOpen, setIsAgentOpen] = useState(false);
  const [previewPictureId, setPreviewPictureId] = useState<string | null>(null);
  const [phoneExport, setPhoneExport] = useState<{ id: string; downloadProof?: DownloadProof } | null>(null);
  const [videoProjectId, setVideoProjectId] = useState<string | null>(null);
  const [readyPictureId, setReadyPictureId] = useState<string | null>(null);
  const [pictureDraftId, setPictureDraftId] = useState<string | null>(null);
  const [pictureEditTarget, setPictureEditTarget] = useState<{ id: string; pageId: string } | null>(null);
  const cancelledPictures = useRef(new Set<string>());
  const startingPictures = useRef(new Set<string>());

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [view, activeProjectId]);

  const trackDriveWrite = useCallback((owner: User, itemKey: string, write: Promise<void>) => {
    const key = driveWriteKey(owner, itemKey);
    const active = activeDriveWrites.current.get(key) ?? new Set<Promise<void>>();
    active.add(write);
    activeDriveWrites.current.set(key, active);
    return write.finally(() => {
      active.delete(write);
      if (active.size === 0) activeDriveWrites.current.delete(key);
    });
  }, []);

  const flushDirtyProjects = useCallback(async (overrideUser?: User) => {
    if (flushTimerRef.current) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    const targetUser = overrideUser || userRef.current;
    const targetUserKey = getUserStorageKey(targetUser);
    if (!targetUser || !targetUserKey) return;
    if (!overrideUser && loadedUserKeyRef.current !== targetUserKey) return;

    const idsToSync = Array.from(dirtyProjectIdsRef.current);
    if (idsToSync.length === 0) return;
    dirtyProjectIdsRef.current.clear();

    const snapshot = projectsRef.current;
    for (const id of idsToSync) {
      if (!overrideUser && loadedUserKeyRef.current !== targetUserKey) break;
      const proj = snapshot.find((p) => p.id === id);
      const key = driveRemovalKey({ kind: 'book', id });
      if (!proj || removedDriveKeys.current.has(key)) continue;
      if (isPictureBookBuilding(proj.pictureBookBuild)) {
        dirtyProjectIdsRef.current.add(id);
        continue;
      }
      try {
        await trackDriveWrite(targetUser, key, CloudService.syncUp(targetUser, proj));
      } catch (err) {
        console.warn(`Background cloud sync failed for "${proj.title}", will retry:`, err);
        if (loadedUserKeyRef.current === targetUserKey && !removedDriveKeys.current.has(key)) {
          dirtyProjectIdsRef.current.add(id);
        }
      }
    }
  }, [trackDriveWrite]);

  useEffect(() => {
    if (view === AppView.DASHBOARD) void flushDirtyProjects();
  }, [view, flushDirtyProjects]);

  const markProjectDirty = useCallback(
    (projectId: string) => {
      if (!projectId) return;
      dirtyProjectIdsRef.current.add(projectId);
      if (flushTimerRef.current) {
        clearTimeout(flushTimerRef.current);
      }
      flushTimerRef.current = setTimeout(() => {
        void flushDirtyProjects();
      }, 3000);
    },
    [flushDirtyProjects]
  );

  const resolveDefaultAuthorName = (currentUser?: User): string => {
    const accountName = getUserDefaultAuthorName(currentUser);
    if (accountName) return accountName;
    return (localStorage.getItem('lore_author_name') || '').trim();
  };

  const backfillBlankAuthorNames = (
    list: BookProject[],
    defaultAuthor: string
  ): BookProject[] => {
    const cleanDefault = defaultAuthor.trim();
    if (!cleanDefault) return list;
    return list.map((p) =>
      p.authorName && p.authorName.trim()
        ? p
        : { ...p, authorName: cleanDefault }
    );
  };

  const mergeProjectLists = (
    localList: BookProject[],
    cloudList: BookProject[]
  ): BookProject[] => {
    const merged = [...localList];
    cloudList.forEach((cp) => {
      const existingIdx = merged.findIndex((p) => p.id === cp.id);
      if (existingIdx !== -1) {
        if ((cp.lastModified || 0) > (merged[existingIdx].lastModified || 0)) {
          merged[existingIdx] = cp;
        }
      } else {
        merged.push(cp);
      }
    });
    return merged;
  };

  const mergeCharacterLists = (
    localList: VaultCharacter[],
    cloudList: VaultCharacter[]
  ): VaultCharacter[] => {
    const merged = [...localList];
    cloudList.forEach((cc) => {
      const existingIdx = merged.findIndex((c) => c.id === cc.id);
      if (existingIdx !== -1) {
        if ((cc.lastModified || 0) > (merged[existingIdx].lastModified || 0)) {
          merged[existingIdx] = cc;
        }
      } else {
        merged.push(cc);
      }
    });
    return merged;
  };

  // Initial Load from User-Scoped Storage (+ Cloud Hydration)
  useEffect(() => {
    const loadData = async () => {
      try {
        const savedUserRaw = localStorage.getItem('lore_user');
        if (!savedUserRaw) {
          loadedUserKeyRef.current = null;
          setProjects([]);
          setVaultCharacters([]);
          setActiveProjectId(null);
          setView(AppView.AUTH);
          return;
        }

        const restored = JSON.parse(savedUserRaw) as User;
        const parsedUser = BACKEND_URL
          ? { ...restored, backendUrl: BACKEND_URL }
          : restored;
        if (BACKEND_URL && restored.backendUrl !== BACKEND_URL) {
          localStorage.setItem('lore_user', JSON.stringify(parsedUser));
        }

        const userKey = getUserStorageKey(parsedUser);
        if (!userKey) {
          localStorage.removeItem('lore_user');
          loadedUserKeyRef.current = null;
          setUser(undefined);
          setProjects([]);
          setVaultCharacters([]);
          setActiveProjectId(null);
          setView(AppView.AUTH);
          return;
        }

        setUser(parsedUser);
        const accountAuthor = getUserDefaultAuthorName(parsedUser);
        if (accountAuthor) {
          localStorage.setItem('lore_author_name', accountAuthor);
        }

        const [localProjects, localCharacters, localExports] = await Promise.all([
          StorageService.getAllProjects(userKey),
          StorageService.getAllCharacters(userKey),
          StorageService.getCloudExports(userKey),
        ]);
        const defaultAuthor = resolveDefaultAuthorName(parsedUser);
        let hydratedProjects = backfillBlankAuthorNames(localProjects, defaultAuthor);
        let hydratedCharacters = localCharacters;
        let hydratedExports = localExports;

        // If this user's new scoped local store is empty on reload, pull their own Drive folder
        if (hydratedProjects.length === 0) {
          try {
            const cloudProjects = await CloudService.syncDown(parsedUser);
            hydratedProjects = backfillBlankAuthorNames(cloudProjects, defaultAuthor);
            await StorageService.saveAllProjects(userKey, hydratedProjects);
          } catch (syncErr) {
            console.warn('Initial cloud hydration skipped:', syncErr);
          }
        }

        if (hydratedCharacters.length === 0) {
          try {
            const cloudCharacters = await CloudService.syncCharactersDown(parsedUser);
            if (cloudCharacters.length > 0) {
              hydratedCharacters = cloudCharacters;
              await StorageService.saveAllCharacters(userKey, hydratedCharacters);
            }
          } catch (charSyncErr) {
            console.warn('Initial character vault hydration skipped:', charSyncErr);
          }
        }

        // Refresh Drive exports & user settings in the background without blocking startup
        Promise.all([
          CloudService.listExports(parsedUser).catch(() => null),
          CloudService.loadUserSettings(parsedUser).catch(() => null),
        ]).then(([remoteExports, remoteSettings]) => {
          if (loadedUserKeyRef.current !== userKey) return;
          if (Array.isArray(remoteExports)) {
            const currentExports = remoteExports.filter((item) =>
              !removedDriveKeys.current.has(driveRemovalKey({ kind: 'export', id: item.id }))
            );
            setCloudExports(currentExports);
            StorageService.saveCloudExports(userKey, currentExports).catch(() => {});
          }
          if (remoteSettings?.modelPreferences) {
            suppressSettingsSyncRef.current = true;
            ModelPreferencesService.savePreferences(remoteSettings.modelPreferences);
            setTimeout(() => {
              suppressSettingsSyncRef.current = false;
            }, 300);
          }
        });

        loadedUserKeyRef.current = userKey;
        setProjects(hydratedProjects);
        setVaultCharacters(hydratedCharacters);
        setCloudExports(hydratedExports);

        const lastActiveId = await StorageService.getActiveProjectId(userKey);
        if (lastActiveId && hydratedProjects.find((p) => p.id === lastActiveId)) {
          setActiveProjectId(lastActiveId);
          setView(AppView.EDITOR);
          if (isPhoneLayout() && !window.history.state?.fromLibrary) {
            window.history.replaceState({ view: AppView.DASHBOARD, loreRoot: true }, '');
            window.history.pushState({ view: AppView.EDITOR, projectId: lastActiveId, fromLibrary: true }, '');
          } else if (!isPhoneLayout()) {
            window.history.replaceState({ view: AppView.EDITOR, projectId: lastActiveId }, '');
          }
        } else {
          setActiveProjectId(null);
          setView(AppView.DASHBOARD);
        }
      } catch (e) {
        console.error('Failed to load data', e);
      } finally {
        setIsLoaded(true);
      }
    };
    loadData();
  }, []);

  // Save changes to User-Scoped Local Storage (ONLY when state matches the loaded user)
  useEffect(() => {
    const currentUserKey = getUserStorageKey(user);
    if (!isLoaded || isLoggingIn || !currentUserKey) return;
    if (loadedUserKeyRef.current !== currentUserKey) return;

    const saveData = async () => {
      try {
        if (loadedUserKeyRef.current !== currentUserKey) return;
        await StorageService.saveAllProjects(currentUserKey, projectsRef.current);
        await StorageService.saveActiveProjectId(currentUserKey, activeProjectId);
      } catch (e: any) {
        if (e.name === 'QuotaExceededError') {
          console.error('Device storage quota exceeded while saving projects.');
        } else {
          console.error('Failed to save project', e);
        }
      }
    };

    const timeout = setTimeout(saveData, 500);
    return () => clearTimeout(timeout);
  }, [projects, activeProjectId, isLoaded, isLoggingIn, user]);

  // Save Character Vault changes to User-Scoped Local Storage (strictly isolated per author)
  useEffect(() => {
    const currentUserKey = getUserStorageKey(user);
    if (!isLoaded || isLoggingIn || !currentUserKey) return;
    if (loadedUserKeyRef.current !== currentUserKey) return;

    const saveCharacters = async () => {
      try {
        if (loadedUserKeyRef.current !== currentUserKey) return;
        await StorageService.saveAllCharacters(currentUserKey, vaultCharacters);
      } catch (e) {
        console.error('Failed to save Character Vault', e);
      }
    };

    const timeout = setTimeout(saveCharacters, 400);
    return () => clearTimeout(timeout);
  }, [vaultCharacters, isLoaded, isLoggingIn, user]);

  // Persist per-user Cloud Exports cache in IndexedDB
  useEffect(() => {
    const currentUserKey = getUserStorageKey(user);
    if (!isLoaded || isLoggingIn || !currentUserKey) return;
    if (loadedUserKeyRef.current !== currentUserKey) return;
    StorageService.saveCloudExports(currentUserKey, cloudExports).catch(() => {});
  }, [cloudExports, isLoaded, isLoggingIn, user]);

  // Auto-sync AI Model Preferences & Author Defaults to the signed-in user's Drive Settings/ folder
  useEffect(() => {
    const currentUserKey = getUserStorageKey(user);
    if (!user || !currentUserKey || !isLoaded || isLoggingIn) return;

    let isFirstEmission = true;
    const unsubscribe = ModelPreferencesService.subscribe((prefs) => {
      if (isFirstEmission) {
        isFirstEmission = false;
        return;
      }
      if (suppressSettingsSyncRef.current) return;
      if (loadedUserKeyRef.current !== currentUserKey) return;

      if (settingsSyncTimerRef.current) {
        clearTimeout(settingsSyncTimerRef.current);
      }
      settingsSyncTimerRef.current = setTimeout(() => {
        if (loadedUserKeyRef.current !== currentUserKey) return;
        CloudService.saveUserSettings(user, {
          modelPreferences: prefs,
          defaultAuthorName: resolveDefaultAuthorName(user),
          updatedAt: Date.now(),
        }).catch(() => {});
      }, 1500);
    });

    return () => {
      unsubscribe();
      if (settingsSyncTimerRef.current) {
        clearTimeout(settingsSyncTimerRef.current);
        settingsSyncTimerRef.current = null;
      }
    };
  }, [user, isLoaded, isLoggingIn]);

  // Flush any pending dirty project uploads if the user switches tabs or hides the browser
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        void flushDirtyProjects();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [flushDirtyProjects]);

  useEffect(() => {
    if (!isLoaded || !user || !isPhoneLayout() || view !== AppView.DASHBOARD || window.history.state?.loreRoot) return;
    window.history.replaceState({ view: AppView.DASHBOARD }, '');
    window.history.pushState({ view: AppView.DASHBOARD, loreRoot: true }, '');
  }, [isLoaded, user, view]);

  // Handle Browser Back Button
  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      const current = activeProjectId
        ? { view: AppView.EDITOR, projectId: activeProjectId, fromLibrary: event.state?.view === AppView.DASHBOARD }
        : { view: AppView.DASHBOARD, loreRoot: true };
      if (isPhoneLayout() && user && !leavingForLibrary.current &&
          (cancelTopDialog() || pictureCreationBack.current?.())) {
        window.history.pushState(current, '');
        return;
      }
      leavingForLibrary.current = false;
      if (!user) {
        setView(AppView.AUTH);
        return;
      }
      const projectId = event.state?.view === AppView.EDITOR ? event.state.projectId : null;
      const navigate = () => {
        setActiveProjectId(projectId);
        setView(projectId ? AppView.EDITOR : AppView.DASHBOARD);
      };
      if (activeProjectId && activeProjectId !== projectId && manuscriptNavigationRef.current) {
        manuscriptNavigationRef.current(navigate, () => {
          window.history.pushState(current, '');
        });
        return;
      }
      navigate();
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [user, activeProjectId]);

  // Track focused task state (hide bottom nav during editors, dialogs, etc.)
  useEffect(() => {
    const focused = view === AppView.EDITOR ||
      isModelModalOpen ||
      isAgentOpen ||
      previewPictureId !== null ||
      phoneExport !== null ||
      videoProjectId !== null ||
      readyPictureId !== null ||
      pictureDraftId !== null ||
      pictureEditTarget !== null;
    setIsFocusedTask(focused);
  }, [view, isModelModalOpen, isAgentOpen, previewPictureId, phoneExport, videoProjectId, readyPictureId, pictureDraftId, pictureEditTarget]);

  // --- Background Generator Logic ---

  const requestWakeLock = async () => {
    try {
      if ('wakeLock' in navigator) {
        wakeLockRef.current = await navigator.wakeLock.request('screen');
      }
    } catch (err: any) {
      if (err.name !== 'NotAllowedError') {
        console.warn(`Wake Lock failed: ${err}`);
      }
    }
  };

  const releaseWakeLock = async () => {
    if (wakeLockRef.current) {
      try {
        await wakeLockRef.current.release();
        wakeLockRef.current = null;
      } catch (err) {
        console.error(`Wake Lock release failed: ${err}`);
      }
    }
  };

  const startBookGeneration = async (projectId: string, style: WritingStyle, chapterNumber?: number, asSample = false) => {
    const project = projectsRef.current.find(item => item.id === projectId);
    const outline = project?.outline;
    const userKey = loadedUserKeyRef.current;
    if (!project || !outline || !userKey || generationRef.current) return;

    const targets = outline.chapters.filter(chapter => {
      if (chapterNumber !== undefined && chapter.chapterNumber !== chapterNumber) return false;
      const existing = project.chapters.find(item => item.chapterNumber === chapter.chapterNumber);
      return !existing || !hasUsableChapterText(existing);
    }).sort((left, right) => left.chapterNumber - right.chapterNumber);
    if (!targets.length) return;
    const pending = new Set(targets.map(chapter => chapter.chapterNumber));
    const completedDuringRun = new Map<number, string>();
    generationRef.current = true;
    setGeneratingProjectId(projectId);

    handlePatchProject(projectId, latest => ({
      ...latest,
      currentStep: 2,
      manuscriptSampleChapter: asSample ? chapterNumber : latest.manuscriptSampleChapter,
      chapters: getManuscriptChapters(latest).map(chapter => chapter.isGenerating
        ? { ...chapter, isGenerating: false }
        : chapter),
    }));

    const updateChapter = (number: number, updates: Partial<ChapterContent>) => {
      handlePatchProject(projectId, latest => ({
        ...latest,
        chapters: latest.chapters.map(chapter => chapter.chapterNumber === number && chapter.isGenerating
          ? { ...chapter, ...updates, isGenerating: false }
          : chapter),
      }));
    };

    try {
      await requestWakeLock();
      for (const chapter of targets) {
        if (loadedUserKeyRef.current !== userKey) break;
        const latest = projectsRef.current.find(item => item.id === projectId);
        if (!latest?.outline) break;
        const target = latest.outline.chapters.find(item => item.chapterNumber === chapter.chapterNumber);
        const existing = latest.chapters.find(item => item.chapterNumber === chapter.chapterNumber);
        if (!target || (existing && hasUsableChapterText(existing))) continue;
        handlePatchProject(projectId, latest => ({
          ...latest,
          chapters: latest.chapters.map(item => item.chapterNumber === chapter.chapterNumber
            ? { ...item, content: '', isGenerating: true, generationError: undefined }
            : item),
        }));
        try {
          const content = await writeChapter({ ...latest, writingStyle: latest.writingStyle ?? style }, target.chapterNumber, completedDuringRun);
          if (loadedUserKeyRef.current !== userKey) break;
          updateChapter(chapter.chapterNumber, { content });
          completedDuringRun.set(chapter.chapterNumber, content);
        } catch (error: any) {
          const pauseBatch = shouldPauseAiBatch(error);
          updateChapter(chapter.chapterNumber, {
            generationError: error?.message || 'This chapter could not be written. Try again.',
          });
          if (pauseBatch) break;
        }
      }
    } finally {
      handlePatchProject(projectId, latest => ({
        ...latest,
        chapters: latest.chapters.map(chapter => pending.has(chapter.chapterNumber) && chapter.isGenerating
          ? { ...chapter, isGenerating: false }
          : chapter),
      }));
      await releaseWakeLock();
      generationRef.current = false;
      setGeneratingProjectId(null);
    }
  };

  // --- End Generator Logic ---

  const handleCreateProject = () => {
    const savedAuthorName = resolveDefaultAuthorName(user);
    const newProject: BookProject = {
      id: crypto.randomUUID(),
      title: 'Untitled Manuscript',
      lastModified: Date.now(),
      sources: [],
      outline: null,
      chapters: [],
      currentStep: 0,
      writingStyle: 'standard',
      authorName: savedAuthorName,
      bookType: 'standard',
    };
    
    setProjects(prev => [newProject, ...prev]);
    markProjectDirty(newProject.id);
    setActiveProjectId(newProject.id);
    setView(AppView.EDITOR);
    window.history.pushState({ fromLibrary: view === AppView.DASHBOARD, view: AppView.EDITOR, projectId: newProject.id }, '');
  };

  const handleCreateChildrensProject = () => {
    const savedAuthorName = resolveDefaultAuthorName(user);
    const newProject: BookProject = {
      id: crypto.randomUUID(),
      title: "Untitled Children's Book",
      lastModified: Date.now(),
      sources: [],
      outline: null,
      chapters: [],
      currentStep: 0,
      writingStyle: 'simple',
      authorName: savedAuthorName,
      bookType: 'childrens',
      childrensConfig: createDefaultChildrensConfig({ targetPageCount: 20 }),
      pictureBookCreationStep: 0,
      characterBible: [],
      picturePages: [],
    };

    setProjects(prev => [newProject, ...prev]);
    markProjectDirty(newProject.id);
    setActiveProjectId(newProject.id);
    setView(AppView.EDITOR);
    window.history.pushState({ fromLibrary: view === AppView.DASHBOARD, view: AppView.EDITOR, projectId: newProject.id }, '');
  };

  const handleImportProject = (imported: BookProject) => {
    const importKey = driveRemovalKey({ kind: 'book', id: imported.id });
    const exists = projects.some(p => p.id === imported.id) || pendingDriveRemovals.current.has(importKey);
    const isKids = imported.bookType === 'childrens';
    const normalized: BookProject = {
      id: exists || typeof imported.id !== 'string' || !imported.id.trim()
        ? crypto.randomUUID()
        : imported.id,
      title: typeof imported.title === 'string' && imported.title.trim()
        ? imported.title.trim().slice(0, 300)
        : 'Imported Project',
      lastModified: Date.now(),
      sources: Array.isArray(imported.sources) ? imported.sources : [],
      outline: imported.outline && typeof imported.outline === 'object' ? imported.outline : null,
      chapters: Array.isArray(imported.chapters) ? imported.chapters : [],
      currentStep: typeof imported.currentStep === 'number' && imported.currentStep >= 0 && imported.currentStep <= 2
        ? imported.currentStep
        : 0,
      customInstruction: typeof imported.customInstruction === 'string' ? imported.customInstruction : undefined,
      writingStyle: imported.writingStyle,
      manuscriptDirection: isKids ? undefined : readSavedManuscriptDirection(imported.manuscriptDirection),
      manuscriptSampleChapter: !isKids && typeof imported.manuscriptSampleChapter === 'number'
        && Number.isSafeInteger(imported.manuscriptSampleChapter) && imported.manuscriptSampleChapter >= 0
        ? imported.manuscriptSampleChapter : undefined,
      seriesId: typeof imported.seriesId === 'string' ? imported.seriesId : undefined,
      seriesIndex: typeof imported.seriesIndex === 'number' ? imported.seriesIndex : undefined,
      audioVoice: typeof imported.audioVoice === 'string' ? imported.audioVoice : undefined,
      authorName:
        typeof imported.authorName === 'string' && imported.authorName.trim()
          ? imported.authorName
          : resolveDefaultAuthorName(user),
      bookType: isKids ? 'childrens' : 'standard',
      childrensConfig: isKids
        ? createDefaultChildrensConfig(imported.childrensConfig)
        : undefined,
      characterBible: isKids
        ? Array.isArray(imported.characterBible)
          ? imported.characterBible
          : []
        : undefined,
      picturePages: isKids
        ? Array.isArray(imported.picturePages)
          ? imported.picturePages
          : []
        : undefined,
      pictureBookLayoutMode: isKids && (imported.pictureBookLayoutMode === 'facing' || imported.pictureBookLayoutMode === 'full-bleed')
        ? imported.pictureBookLayoutMode
        : undefined,
    };

    cancelledPictures.current.delete(normalized.id);
    const restoredKey = driveRemovalKey({ kind: 'book', id: normalized.id });
    removedDriveKeys.current.delete(restoredKey);
    dismissDriveRemoval(restoredKey);
    setProjects(prev => [normalized, ...prev]);
    markProjectDirty(normalized.id);
  };

  const handleCreateProjectFromTrend = (trend: MarketTrendIdea) => {
    const savedAuthorName = resolveDefaultAuthorName(user);
    const ideaTitle = (trend.bookTitle || trend.genre || 'Untitled Book Idea').trim();
    const isChildrensTrend = trend.category === 'childrens';

    const briefLines = [
      `BOOK TITLE: ${ideaTitle}`,
      `GENRE / TREND: ${trend.genre}`,
      '',
      'CORE BOOK CONCEPT & PREMISE:',
      trend.bookIdeaPrompt,
    ];

    if (trend.targetAudience) {
      briefLines.push('', `TARGET AUDIENCE:\n${trend.targetAudience}`);
    }
    if (trend.whyTrending) {
      briefLines.push('', `MARKET MOMENTUM (WHY IT IS TRENDING):\n${trend.whyTrending}`);
    }
    if (trend.salesPotential) {
      briefLines.push('', `SALES & DEMAND SIGNAL:\n${trend.salesPotential}`);
    }

    const conceptSource: Source = {
      id: crypto.randomUUID(),
      type: SourceType.TEXT,
      name: `Market Concept: ${trend.genre}`,
      content: briefLines.join('\n'),
      isProcessing: false,
    };

    const newProject: BookProject = isChildrensTrend
      ? {
          id: crypto.randomUUID(),
          title: ideaTitle,
          lastModified: Date.now(),
          sources: [conceptSource],
          outline: null,
          chapters: [],
          currentStep: 0,
          customInstruction: trend.specialInstructions || '',
          writingStyle: trend.recommendedStyle || 'simple',
          authorName: savedAuthorName,
          bookType: 'childrens',
          childrensConfig: createDefaultChildrensConfig({
            ageGroup: trend.ageGroup || '3-5',
            trimSize: trend.trimSize || '8.5x8.5',
            artStylePreset: trend.artStylePreset || 'watercolor',
            storyStyle: trend.storyStyle || 'rhyming',
          }),
          characterBible: [],
          picturePages: [],
        }
      : {
          id: crypto.randomUUID(),
          title: ideaTitle,
          lastModified: Date.now(),
          sources: [conceptSource],
          outline: null,
          chapters: [],
          currentStep: 0,
          customInstruction: trend.specialInstructions || '',
          writingStyle: trend.recommendedStyle || 'standard',
          authorName: savedAuthorName,
          bookType: 'standard',
        };

    setProjects(prev => [newProject, ...prev]);
    markProjectDirty(newProject.id);
    setActiveProjectId(newProject.id);
    setView(AppView.EDITOR);
    window.history.pushState({ fromLibrary: view === AppView.DASHBOARD, view: AppView.EDITOR, projectId: newProject.id }, '');
  };

  const handleCreateSequel = (originalProject: BookProject) => {
     const seriesId = originalProject.seriesId || crypto.randomUUID();
     const nextIndex = (originalProject.seriesIndex || 1) + 1;

     if (!originalProject.seriesId) {
        const updatedOriginal = { ...originalProject, seriesId, seriesIndex: 1 };
        handleUpdateProject(updatedOriginal);
     }

     if (originalProject.bookType === 'childrens') {
       const priorBeats =
         originalProject.picturePages && originalProject.picturePages.length > 0
           ? originalProject.picturePages
               .map(p => `Page ${p.pageNumber}: ${p.storyText}`)
               .join('\n')
           : originalProject.outline?.chapters
               .map(c => `Page ${c.chapterNumber}: ${c.summary}`)
               .join('\n') || 'No previous story beats available.';

       const contextContent = `PREVIOUS CHILDREN'S BOOK CONTEXT (Book ${originalProject.seriesIndex || 1} in Series):
Title: ${originalProject.outline?.title || originalProject.title}
Synopsis: ${originalProject.outline?.description || 'No description available.'}

PREVIOUS STORY BEATS:
${priorBeats}
`;

       const contextSource: Source = {
         id: crypto.randomUUID(),
         type: SourceType.TEXT,
         name: `Series Context: ${originalProject.title}`,
         content: contextContent,
         isProcessing: false,
       };

       // Carry over entire Character Bible (including turnaround sheets, Visual DNA & outfits) as independent snapshots
       const carriedCharacters = (originalProject.characterBible || []).map(c => ({
         ...c,
         visualDNA: c.visualDNA ? { ...c.visualDNA } : undefined,
         outfits: Array.isArray(c.outfits) ? c.outfits.map(o => ({ ...o })) : undefined,
       }));
       const carriedConfig = createDefaultChildrensConfig({
         ...originalProject.childrensConfig,
         dedication: '',
         typography: originalProject.childrensConfig?.typography
           ? { ...originalProject.childrensConfig.typography }
           : undefined,
       });

       const newKidsSequel: BookProject = {
         id: crypto.randomUUID(),
         title: `Sequel to ${originalProject.title}`,
         lastModified: Date.now(),
         sources: [contextSource],
         outline: null,
         chapters: [],
         currentStep: 0,
         seriesId,
         seriesIndex: nextIndex,
         authorName: originalProject.authorName || resolveDefaultAuthorName(user),
         audioVoice: originalProject.audioVoice,
         bookType: 'childrens',
         childrensConfig: carriedConfig,
         pictureBookCreationStep: 0,
         pictureBookLayoutMode: originalProject.pictureBookLayoutMode,
         characterBible: carriedCharacters,
         picturePages: [],
       };

       setProjects(prev => [newKidsSequel, ...prev]);
       markProjectDirty(newKidsSequel.id);
       setActiveProjectId(newKidsSequel.id);
       setView(AppView.EDITOR);
       window.history.pushState({ fromLibrary: view === AppView.DASHBOARD, view: AppView.EDITOR, projectId: newKidsSequel.id }, '');
       return;
     }

     const contextContent = `PREVIOUS BOOK CONTEXT:
Title: ${originalProject.title}
Description: ${originalProject.outline?.description || 'No description available.'}

CHAPTER SUMMARIES:
${originalProject.outline?.chapters.map(c => `Chapter ${c.chapterNumber}: ${c.title}\n${c.summary}`).join('\n\n') || 'No chapters available.'}
`;

    const contextSource: Source = {
      id: crypto.randomUUID(),
      type: SourceType.TEXT,
      name: `Context: ${originalProject.title}`,
      content: contextContent,
      isProcessing: false
    };

    const newProject: BookProject = {
      id: crypto.randomUUID(),
      title: `Sequel to ${originalProject.title}`,
      lastModified: Date.now(),
      sources: [contextSource],
      outline: null,
      chapters: [],
      currentStep: 0,
      seriesId: seriesId,
      seriesIndex: nextIndex,
      authorName: originalProject.authorName || resolveDefaultAuthorName(user),
      bookType: 'standard',
    };

    setProjects(prev => [newProject, ...prev]);
    markProjectDirty(newProject.id);
    setActiveProjectId(newProject.id);
    setView(AppView.EDITOR);
    window.history.pushState({ fromLibrary: view === AppView.DASHBOARD, view: AppView.EDITOR, projectId: newProject.id }, '');
  };

  const handleUpdateProject = (updatedProject: BookProject) => {
    setProjects(prev => prev.map(p => p.id === updatedProject.id ? updatedProject : p));
    markProjectDirty(updatedProject.id);
  };

  const handlePatchProject = (projectId: string, updater: (project: BookProject) => BookProject) => {
    const ownerKey = getUserStorageKey(user);
    if (!ownerKey || loadedUserKeyRef.current !== ownerKey) return;
    const lastModified = Date.now();
    setProjects(previous => previous.map(project => {
      if (project.id !== projectId || loadedUserKeyRef.current !== ownerKey) return project;
      const updated = updater(project);
      return updated === project ? project : { ...updated, lastModified };
    }));
    markProjectDirty(projectId);
  };

  const buildBookFromAgent = async (
    plan: BookAgentPlan,
    onProgress: (progress: AgentBuildProgress) => void,
    isCancelled: () => boolean
  ): Promise<AgentBuildResult> => {
    const ownerKey = getUserStorageKey(user);
    if (!user || !ownerKey || loadedUserKeyRef.current !== ownerKey) {
      return { ok: false, error: 'Your session changed. Sign in again before building a book.' };
    }
    if (generationRef.current) {
      return {
        ok: false,
        error: 'Another book is already being written. Wait for it to finish, then try again.',
      };
    }

    generationRef.current = true;
    const projectId = crypto.randomUUID();
    const isKids = plan.bookType === 'childrens';
    const sourceNotes = plan.sourceNotes.trim();
    const sources: Source[] = sourceNotes
      ? [
          {
            id: crypto.randomUUID(),
            type: SourceType.TEXT,
            name: 'Agent brief',
            content: sourceNotes,
            isProcessing: false,
          },
        ]
      : [];

    const customInstruction = [
      plan.customInstruction.trim(),
      plan.audience.trim() ? `Target audience: ${plan.audience.trim()}.` : '',
      plan.tone.trim() ? `Tone: ${plan.tone.trim()}.` : '',
      !isKids && plan.chapterCount > 0
        ? `The finished outline must contain exactly ${plan.chapterCount} entries total. Count the Introduction if the outline includes one.`
        : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    const project: BookProject = {
      id: projectId,
      title: plan.title.trim() || 'Untitled Book',
      lastModified: Date.now(),
      sources,
      outline: null,
      chapters: [],
      currentStep: 0,
      writingStyle: plan.writingStyle || 'standard',
      customInstruction,
      authorName: resolveDefaultAuthorName(user),
      bookType: plan.bookType,
      ...(isKids
        ? {
            childrensConfig: createDefaultChildrensConfig({
              ageGroup: plan.childrensAgeGroup,
              storyStyle: plan.childrensStoryStyle,
              artStylePreset: plan.childrensArtStyle,
              targetPageCount:
                plan.childrensPageCount > 0 ? plan.childrensPageCount : 24,
              dedication: plan.dedication,
            }),
            characterBible: [],
            picturePages: [],
          }
        : {}),
    };

    setProjects((previous) => [project, ...previous]);
    markProjectDirty(projectId);
    setGeneratingProjectId(projectId);

    try {
      if (isKids) {
        onProgress({
          phase: 'storyboard',
          completed: 0,
          total: 1,
          label: 'Writing the storyboard',
        });
        const config = createDefaultChildrensConfig(project.childrensConfig);
        const storyboard = await generateChildrensStoryboard(
          sources,
          config,
          [],
          customInstruction,
          'full-bleed'
        );
        const pages: PicturePage[] = storyboard.pages.map((page, index) => ({
          id: crypto.randomUUID(),
          pageNumber: index + 1,
          storyText: page.storyText,
          illustrationPrompt: page.illustrationPrompt,
          characterIds: page.characterIds,
          layout: page.layout,
          imageStatus: 'idle',
        }));
        const title = storyboard.title.trim() || project.title;
        handlePatchProject(projectId, (latest) => {
          const latestConfig = createDefaultChildrensConfig(latest.childrensConfig);
          return {
            ...latest,
            title,
            outline: {
              title,
              description: storyboard.description || plan.description,
              chapters: pages.map((page) => ({
                chapterNumber: page.pageNumber,
                title: `Page ${page.pageNumber}`,
                summary: page.storyText,
              })),
            },
            picturePages: pages,
            childrensConfig: {
              ...latestConfig,
              dedication:
                storyboard.dedication || latestConfig.dedication || plan.dedication,
            },
            currentStep: 1,
          };
        });
        onProgress({
          phase: 'done',
          completed: 1,
          total: 1,
          label: 'Storyboard ready',
        });
        return { ok: true, projectId, title, pageCount: pages.length };
      }

      onProgress({
        phase: 'outline',
        completed: 0,
        total: 1,
        label: 'Structuring the chapters',
      });
      const generatedOutline = await generateOutline(sources, {
        customInstruction, style: project.writingStyle,
      });
      const outline = {
        ...generatedOutline,
        title: generatedOutline.title?.trim() || project.title,
        description: generatedOutline.description?.trim() || plan.description,
      };

      if (isCancelled()) {
        handlePatchProject(projectId, (latest) => ({
          ...latest,
          title: outline.title,
          outline,
          chapters: getManuscriptChapters({ ...latest, outline }),
          currentStep: 1,
        }));
        return {
          ok: true,
          cancelled: true,
          projectId,
          title: outline.title,
          chapterCount: 0,
        };
      }

      const chapters = [...outline.chapters].sort(
        (a, b) => a.chapterNumber - b.chapterNumber
      );
      if (chapters.length === 0) {
        handlePatchProject(projectId, (latest) => ({
          ...latest,
          title: outline.title,
          outline,
          currentStep: 1,
        }));
        return {
          ok: false,
          projectId,
          title: outline.title,
          error: 'The outline came back without chapters. Open the book and add one, or ask me to try again.',
        };
      }

      handlePatchProject(projectId, (latest) => ({
        ...latest,
        title: outline.title,
        outline,
        chapters: getManuscriptChapters({ ...latest, outline }),
        currentStep: 2,
      }));

      let completed = 0;
      const completedDuringRun = new Map<number, string>();
      const failedChapters: string[] = [];
      for (let index = 0; index < chapters.length; index += 1) {
        if (isCancelled()) break;
        if (loadedUserKeyRef.current !== ownerKey) {
          return {
            ok: false,
            projectId,
            title: outline.title,
            chapterCount: completed,
            error:
              'Your session changed while the book was being written. Sign in again and open the book to finish it.',
          };
        }
        const chapter = chapters[index];
        onProgress({
          phase: 'chapter',
          completed: index,
          total: chapters.length,
          label: `Writing ${chapter.title || `chapter ${chapter.chapterNumber}`}`,
        });
        handlePatchProject(projectId, (latest) => ({
          ...latest,
          chapters: getManuscriptChapters(latest).map((item) =>
            item.chapterNumber === chapter.chapterNumber
              ? { ...item, content: '', isGenerating: true, generationError: undefined }
              : item
          ),
        }));

        try {
          const latest = projectsRef.current.find(item => item.id === projectId);
          const writingProject = latest?.outline ? latest : { ...(latest ?? project), outline };
          const content = await writeChapter(writingProject, chapter.chapterNumber, completedDuringRun);
          completedDuringRun.set(chapter.chapterNumber, content);
          handlePatchProject(projectId, (latest) => ({
            ...latest,
            chapters: getManuscriptChapters(latest).map((item) =>
              item.chapterNumber === chapter.chapterNumber
                ? { ...item, content, isGenerating: false, generationError: undefined }
                : item
            ),
          }));
          completed += 1;
        } catch (error: any) {
          const pauseBatch = shouldPauseAiBatch(error);
          const message = error?.message || 'This chapter could not be written. Retry it from the manuscript.';
          handlePatchProject(projectId, (latest) => ({
            ...latest,
            chapters: getManuscriptChapters(latest).map((item) =>
              item.chapterNumber === chapter.chapterNumber
                ? {
                    ...item,
                    isGenerating: false,
                    generationError: message,
                  }
                : item
            ),
          }));
          if (pauseBatch) {
            return {
              ok: false,
              projectId,
              title: outline.title,
              chapterCount: completed,
              error: message,
            };
          }
          failedChapters.push(chapter.title || `chapter ${chapter.chapterNumber}`);
        }
      }

      handlePatchProject(projectId, (latest) => ({
        ...latest,
        chapters: getManuscriptChapters(latest).map((item) =>
          item.isGenerating ? { ...item, isGenerating: false } : item
        ),
      }));
      const cancelled = isCancelled() && completed < chapters.length;
      onProgress({
        phase: 'done',
        completed,
        total: chapters.length,
        label: cancelled
          ? 'Stopped — progress saved'
          : failedChapters.length > 0
            ? 'Finished with some chapters missing'
            : 'Manuscript complete',
      });
      return {
        ok: cancelled || failedChapters.length === 0,
        cancelled,
        projectId,
        title: outline.title,
        chapterCount: completed,
        error:
          failedChapters.length > 0
            ? `${failedChapters.length} chapter${
                failedChapters.length === 1 ? '' : 's'
              } could not be written. Open the book to retry from the manuscript.`
            : undefined,
      };
    } catch (error: any) {
      return {
        ok: false,
        projectId,
        title: project.title,
        error:
          error?.message ||
          'The build stopped unexpectedly. Your project was saved with whatever finished.',
      };
    } finally {
      generationRef.current = false;
      setGeneratingProjectId(null);
      markProjectDirty(projectId);
    }
  };

  const handleOpenAgentProject = (projectId: string) => {
    const project = projectsRef.current.find((item) => item.id === projectId);
    if (!project) return;
    setIsAgentOpen(false);
    setActiveProjectId(projectId);
    setView(AppView.EDITOR);
    window.history.pushState({ fromLibrary: view === AppView.DASHBOARD, view: AppView.EDITOR, projectId }, '');
  };

  const isCurrentWorkspace = (owner: User) =>
    userRef.current === owner && loadedUserKeyRef.current === getUserStorageKey(owner);

  const dismissDriveRemoval = (key: string) => {
    setDriveRemovalNotices((notices) => notices.filter((notice) => driveRemovalKey(notice) !== key));
  };

  const runDriveRemoval = async (owner: User, removal: DriveRemoval) => {
    const key = driveRemovalKey(removal);
    if (!isCurrentWorkspace(owner) || pendingDriveRemovals.current.has(key)) return false;
    pendingDriveRemovals.current.add(key);

    const showStatus = (status: DriveRemovalNotice['status']) => {
      const next = { ...removal, status };
      setDriveRemovalNotices((notices) => notices.some((notice) => driveRemovalKey(notice) === key)
        ? notices.map((notice) => driveRemovalKey(notice) === key ? next : notice)
        : [...notices.filter((notice) => notice.status !== 'success'), next]);
    };

    showStatus('pending');
    try {
      const writes = activeDriveWrites.current.get(driveWriteKey(owner, key));
      if (writes?.size) await Promise.allSettled([...writes]);
      if (!isCurrentWorkspace(owner)) return false;
      await removeFromDrive[removal.kind](owner, removal.id);
      if (!isCurrentWorkspace(owner)) return false;
      if (removal.kind === 'export') {
        removedDriveKeys.current.add(key);
        setCloudExports((items) => items.filter((item) => item.id !== removal.id));
      }
      showStatus('success');
      return true;
    } catch (error) {
      console.warn('Could not remove Drive item:', error);
      if (isCurrentWorkspace(owner)) showStatus('error');
      return false;
    } finally {
      if (isCurrentWorkspace(owner)) pendingDriveRemovals.current.delete(key);
    }
  };

  const handleDeleteProject = async (id: string) => {
    const book = projectsRef.current.find((item) => item.id === id);
    if (!book || !user || !await confirm({
      title: 'Delete book?',
      description: 'Remove "' + book.title + '" from this device and move any synced backup to Google Drive Trash.',
      action: 'Delete book',
      swipe: 'Swipe to delete book',
    }) || !isCurrentWorkspace(user)) return false;

    removedDriveKeys.current.add(driveRemovalKey({ kind: 'book', id }));
    cancelledPictures.current.add(id);
    dirtyProjectIdsRef.current.delete(id);
    setProjects(prev => prev.filter(p => p.id !== id));
    if (activeProjectId === id) {
      setActiveProjectId(null);
      setView(AppView.DASHBOARD);
      window.history.replaceState({ view: AppView.DASHBOARD }, '');
    }
    void runDriveRemoval(user, { id, label: book.title, kind: 'book' });
    return true;
  };

  const handleSelectProject = (project: BookProject) => {
    setActiveProjectId(project.id);
    setView(AppView.EDITOR);
    window.history.pushState({ fromLibrary: view === AppView.DASHBOARD, view: AppView.EDITOR, projectId: project.id }, '');
  };

  const handleBackToDashboard = () => {
    setPictureDraftId(null);
    if (isPhoneLayout() && window.history.state?.fromLibrary) {
      leavingForLibrary.current = true;
      window.history.back();
      return;
    }
    setActiveProjectId(null);
    setView(AppView.DASHBOARD);
    if (isPhoneLayout()) window.history.replaceState({ view: AppView.DASHBOARD }, '');
    else window.history.pushState({ view: AppView.DASHBOARD }, '');
  };

  const handleLogin = async (
    loggedInUser: User,
    options?: { isNewAccount?: boolean }
  ) => {
    setPreviewPictureId(null);
    setReadyPictureId(null);
    setPictureDraftId(null);
    setPictureEditTarget(null);
    setPhoneExport(null);
    setVideoProjectId(null);
    mobileLibraryPosition.current = null;
    phoneChapterPositions.current.clear();
    phonePagePositions.current.clear();
    // Immediately detach any previous account's projects, characters & exports BEFORE switching users
    loadedUserKeyRef.current = null;
    dirtyProjectIdsRef.current.clear();
    setIsLoggingIn(true);
    setProjects([]);
    setVaultCharacters([]);
    setCloudExports([]);
    setActiveProjectId(null);

    const normalizedUser = BACKEND_URL
      ? { ...loggedInUser, backendUrl: BACKEND_URL }
      : loggedInUser;
    const userKey = getUserStorageKey(normalizedUser);

    setUser(normalizedUser);
    localStorage.setItem('lore_user', JSON.stringify(normalizedUser));

    const accountAuthor = getUserDefaultAuthorName(normalizedUser);
    if (accountAuthor) {
      localStorage.setItem('lore_author_name', accountAuthor);
    } else {
      localStorage.removeItem('lore_author_name');
    }

    try {
      if (options?.isNewAccount) {
        // Brand-new account ALWAYS starts with a completely clean, empty library, vault & exports
        if (userKey) {
          await StorageService.saveAllProjects(userKey, []);
          await StorageService.saveAllCharacters(userKey, []);
          await StorageService.saveCloudExports(userKey, []);
          await StorageService.saveActiveProjectId(userKey, null);
          loadedUserKeyRef.current = userKey;
        }
        setProjects([]);
        setVaultCharacters([]);
        setCloudExports([]);
        // Save initial settings for the new account in the background
        CloudService.saveUserSettings(normalizedUser, {
          modelPreferences: ModelPreferencesService.getPreferences(),
          defaultAuthorName: accountAuthor,
          updatedAt: Date.now(),
        }).catch(() => {});
      } else {
        // Returning account: load ONLY this account's own local store + this account's own Drive folder
        const [ownLocalProjects, ownLocalCharacters, ownLocalExports] = userKey
          ? await Promise.all([
              StorageService.getAllProjects(userKey),
              StorageService.getAllCharacters(userKey),
              StorageService.getCloudExports(userKey),
            ])
          : [[], [], []];

        const [
          ownCloudProjects,
          ownCloudCharacters,
          ownCloudExports,
          remoteSettings,
        ] = await Promise.all([
          CloudService.syncDown(normalizedUser).catch((syncErr) => {
            console.error('Auto-sync on login failed', syncErr);
            return [] as BookProject[];
          }),
          CloudService.syncCharactersDown(normalizedUser).catch((charSyncErr) => {
            console.warn('Character vault cloud sync on login skipped:', charSyncErr);
            return [] as VaultCharacter[];
          }),
          CloudService.listExports(normalizedUser).catch((expErr) => {
            console.warn('Drive exports list on login skipped:', expErr);
            return null as CloudExportRecord[] | null;
          }),
          CloudService.loadUserSettings(normalizedUser).catch(() => null),
        ]);

        if (remoteSettings?.modelPreferences) {
          suppressSettingsSyncRef.current = true;
          ModelPreferencesService.savePreferences(remoteSettings.modelPreferences);
          setTimeout(() => {
            suppressSettingsSyncRef.current = false;
          }, 300);
        }

        const mergedOwn = mergeProjectLists(ownLocalProjects, ownCloudProjects);
        const hydrated = backfillBlankAuthorNames(
          mergedOwn,
          accountAuthor || (localStorage.getItem('lore_author_name') || '')
        );
        const mergedCharacters = mergeCharacterLists(
          ownLocalCharacters,
          ownCloudCharacters
        );
        const resolvedExports = Array.isArray(ownCloudExports)
          ? ownCloudExports
          : ownLocalExports;

        if (userKey) {
          await StorageService.saveAllProjects(userKey, hydrated);
          await StorageService.saveAllCharacters(userKey, mergedCharacters);
          await StorageService.saveCloudExports(userKey, resolvedExports);
          loadedUserKeyRef.current = userKey;
        }
        setProjects(hydrated);
        setVaultCharacters(mergedCharacters);
        setCloudExports(resolvedExports);
      }
    } finally {
      setIsLoggingIn(false);
      setView(AppView.DASHBOARD);
      window.history.replaceState({ view: AppView.DASHBOARD }, '');
    }
  };

  const handleLogout = () => {
    setPreviewPictureId(null);
    setReadyPictureId(null);
    setPictureDraftId(null);
    setPictureEditTarget(null);
    setPhoneExport(null);
    setVideoProjectId(null);
    mobileLibraryPosition.current = null;
    phoneChapterPositions.current.clear();
    phonePagePositions.current.clear();
    // Best-effort flush of any unsaved dirty projects for the departing user before detaching state
    const departingUser = userRef.current;
    if (departingUser && dirtyProjectIdsRef.current.size > 0) {
      void flushDirtyProjects(departingUser);
    }
    // Detach persistence guard FIRST so clearing state never overwrites the signed-out user's IndexedDB
    loadedUserKeyRef.current = null;
    dirtyProjectIdsRef.current.clear();
    pendingDriveRemovals.current.clear();
    removedDriveKeys.current.clear();
    setDriveRemovalNotices([]);
    setUser(undefined);
    setProjects([]);
    setVaultCharacters([]);
    setCloudExports([]);
    setActiveProjectId(null);
    localStorage.removeItem('lore_user');
    localStorage.removeItem('lore_author_name');
    setView(AppView.AUTH);
    window.history.replaceState({ view: AppView.AUTH }, '');
  };

  const handleSyncProjects = (cloudProjects: BookProject[]) => {
    setProjects((prev) =>
      backfillBlankAuthorNames(
        mergeProjectLists(prev, cloudProjects.filter((item) =>
          !removedDriveKeys.current.has(driveRemovalKey({ kind: 'book', id: item.id }))
        )),
        resolveDefaultAuthorName(user)
      )
    );
  };

  const handleSyncCharacters = (cloudCharacters: VaultCharacter[]) => {
    setVaultCharacters((prev) => mergeCharacterLists(prev, cloudCharacters.filter((item) =>
      !removedDriveKeys.current.has(driveRemovalKey({ kind: 'character', id: item.id }))
    )));
  };

  const handleExportSaved = (record: CloudExportRecord) => {
    removedDriveKeys.current.delete(driveRemovalKey({ kind: 'export', id: record.id }));
    setCloudExports((prev) => {
      const filtered = prev.filter(
        (item) =>
          item.id !== record.id &&
          !(
            item.fileName === record.fileName &&
            (item.projectTitle || '') === (record.projectTitle || '')
          )
      );
      return [record, ...filtered];
    });
  };

  const handleSyncExports = (exportsList: CloudExportRecord[]) => {
    setCloudExports(exportsList.filter((item) =>
      !removedDriveKeys.current.has(driveRemovalKey({ kind: 'export', id: item.id }))
    ));
  };

  const handleDeleteExport = async (fileId: string) => {
    const target = cloudExports.find((item) => item.id === fileId);
    if (!user || !target || pendingDriveRemovals.current.has(driveRemovalKey({ kind: 'export', id: fileId })) || !await confirm({
      title: 'Remove export?',
      description: 'Move "' + target.fileName + '" from your Google Drive Exports folder to Trash.',
      action: 'Remove export',
    })) return false;

    return runDriveRemoval(user, { id: fileId, label: target.fileName, kind: 'export' });
  };

  const handleSaveVaultCharacter = (character: VaultCharacter) => {
    const stamped: VaultCharacter = {
      ...character,
      lastModified: Date.now(),
    };
    setVaultCharacters((prev) => {
      const exists = prev.some((c) => c.id === stamped.id);
      if (exists) {
        return prev.map((c) => (c.id === stamped.id ? stamped : c));
      }
      return [stamped, ...prev];
    });
    if (user) {
      const key = driveRemovalKey({ kind: 'character', id: stamped.id });
      void trackDriveWrite(user, key, CloudService.syncCharacterUp(user, stamped)).catch((err) =>
        console.warn('Character cloud sync skipped:', err)
      );
    }
  };

  const handleDeleteVaultCharacter = async (id: string) => {
    const target = vaultCharacters.find((item) => item.id === id);
    if (!user || !target || !await confirm({
      title: 'Delete character?',
      description: 'Remove "' + target.name + '" from your Character Vault. Books that use this character keep their saved copy.',
      action: 'Delete character',
    }) || !isCurrentWorkspace(user)) return false;

    removedDriveKeys.current.add(driveRemovalKey({ kind: 'character', id }));
    setVaultCharacters((items) => items.filter((item) => item.id !== id));
    void runDriveRemoval(user, { id, label: target.name, kind: 'character' });
    return true;
  };

  const handleDuplicateVaultCharacter = (character: VaultCharacter) => {
    const copy: VaultCharacter = {
      ...character,
      id: crypto.randomUUID(),
      name: `${character.name || 'Character'} (Copy)`,
      status: 'draft',
      visualDNA: { ...character.visualDNA },
      outfits: (character.outfits || []).map((o) => ({
        ...o,
        id: crypto.randomUUID(),
      })),
      sourcePhotos: Array.isArray(character.sourcePhotos)
        ? [...character.sourcePhotos]
        : character.sourcePhotoData
          ? [character.sourcePhotoData]
          : [],
      previousTurnaroundSheetUrl: undefined,
      lastModified: Date.now(),
    };
    handleSaveVaultCharacter(copy);
  };

  const handleToggleLockVaultCharacter = (character: VaultCharacter) => {
    const nextStatus = character.status === 'locked' ? 'draft' : 'locked';
    if (nextStatus === 'locked' && !character.turnaroundSheetUrl) return;
    handleSaveVaultCharacter({
      ...character,
      status: nextStatus,
      lastModified: Date.now(),
    });
  };

  const getPictureBuildProject = useCallback((id: string, ownerKey: string) =>
    loadedUserKeyRef.current === ownerKey && !cancelledPictures.current.has(id)
      ? projectsRef.current.find((project) => project.id === id)
      : undefined, []);

  const applyPictureBuildUpdate = useCallback((project: BookProject, ownerKey: string) => {
    const before = getPictureBuildProject(project.id, ownerKey);
    if (!before || before.lastModified >= project.lastModified) return;
    projectsRef.current = projectsRef.current.map((item) => item.id === project.id ? project : item);
    setProjects((previous) => previous.map((item) =>
      item.id === project.id && item.lastModified < project.lastModified ? project : item
    ));
    markProjectDirty(project.id);
    if (before.pictureBookBuild?.phase !== 'ready' && project.pictureBookBuild?.phase === 'ready') setReadyPictureId(project.id);
  }, [getPictureBuildProject, markProjectDirty]);

  const runningPictureId = usePictureBookBuilds({
    ownerKey: isLoaded && !isLoggingIn ? getUserStorageKey(user) : null,
    projects,
    getCurrent: getPictureBuildProject,
    onUpdate: applyPictureBuildUpdate,
  });

  const startPictureBookBuild = async (id: string) => {
    const ownerKey = getUserStorageKey(user);
    const project = ownerKey ? getPictureBuildProject(id, ownerKey) : undefined;
    if (!ownerKey || !project || startingPictures.current.has(id) || isPictureBookBuilding(project.pictureBookBuild)) return;
    startingPictures.current.add(id);
    setPictureDraftId(null);
    const next = { ...preparePictureBookRetry(project), lastModified: Math.max(Date.now(), project.lastModified + 1) };
    try {
      await StorageService.saveProjectCheckpoint(ownerKey, next);
      applyPictureBuildUpdate(next, ownerKey);
    } catch {
      applyPictureBuildUpdate({
        ...next,
        pictureBookBuild: { phase: 'needs-attention', error: 'Lore could not save this job on your device. Try again.' },
      }, ownerKey);
    } finally {
      startingPictures.current.delete(id);
    }
  };

  const openPicturePreview = (project: BookProject) => {
    setReadyPictureId((current) => current === project.id ? null : current);
    setPreviewPictureId(project.id);
  };

  const openPictureEditor = (project: BookProject, pageId?: string) => {
    setPreviewPictureId(null);
    setPictureDraftId(project.id);
    setPictureEditTarget(pageId ? { id: project.id, pageId } : null);
    handlePatchProject(project.id, (latest) => latest.currentStep === 2 ? latest : { ...latest, currentStep: 2 });
    if (activeProjectId !== project.id) handleSelectProject(project);
  };

  const activeProject = projects.find(p => p.id === activeProjectId);
  const readyPicture = projects.find((project) => project.id === readyPictureId);
  const previewPicture = projects.find((project) => project.id === previewPictureId);
  const exportingBook = projects.find(({ id }) => id === phoneExport?.id);
  const videoBook = projects.find(({ id }) => id === videoProjectId);

  if (!isLoaded || isLoggingIn) {
    return (
      <main className="lore-loading" role="status">
        <Loader2 size={28} className="animate-spin motion-reduce:animate-none" />
        <p>{isLoggingIn ? 'Syncing your library…' : 'Opening Lore…'}</p>
      </main>
    );
  }

  return (
    <>
      <OfflineIndicator />
      <AppUpdateNotice bookIsGenerating={Boolean(generatingProjectId || runningPictureId)} />
      {isModelModalOpen && <ModelSelectorModal onClose={() => setIsModelModalOpen(false)} />}
      {/* Auth Screen (Priority 2) */}
      {(!user || view === AppView.AUTH) ? (
        <AuthScreen onLogin={handleLogin} />
      ) : (
        /* Main App */
        (view === AppView.EDITOR && activeProject) ? (
          activeProject.bookType === 'childrens' ? (
            isPictureBookBuilding(activeProject.pictureBookBuild) ||
            (activeProject.pictureBookBuild?.phase === 'needs-attention' && pictureDraftId !== activeProject.id)
              ? (
                <PictureBookBuildProgress
                  key={activeProject.id}
                  project={activeProject}
                  queued={Boolean(runningPictureId && runningPictureId !== activeProject.id && isPictureBookBuilding(activeProject.pictureBookBuild))}
                  onBack={handleBackToDashboard}
                  onRetry={() => startPictureBookBuild(activeProject.id)}
                  onEdit={() => {
                    if (activeProject.picturePages?.length) openPictureEditor(activeProject);
                    else handlePatchProject(activeProject.id, (latest) => ({ ...latest, pictureBookBuild: undefined, pictureBookCreationStep: 3 }));
                  }}
                />
              ) : !activeProject.picturePages?.length && (activeProject.currentStep === 0 || activeProject.pictureBookCreationStep !== undefined) ? (
                <PictureBookCreation
                  key={activeProject.id}
                  project={activeProject}
                  vaultCharacters={vaultCharacters}
                  onSaveCharacter={handleSaveVaultCharacter}
                  onPatch={(update) => handlePatchProject(activeProject.id, update)}
                  onBack={handleBackToDashboard}
                  phoneBack={pictureCreationBack}
                  onCreate={() => startPictureBookBuild(activeProject.id)}
                />
              ) : (
            <KidsProjectEditor
              key={activeProject.id}
              project={activeProject}
              onPatchProject={handlePatchProject}
              onBack={handleBackToDashboard}
              user={user}
              onOpenModels={() => setIsModelModalOpen(true)}
              vaultCharacters={vaultCharacters}
              editPageRequest={pictureEditTarget?.id === activeProject.id ? pictureEditTarget : undefined}
              onEditRequestHandled={() => setPictureEditTarget(null)}
              phonePagePositions={phonePagePositions.current}
              onPreviewBook={canPreviewPictureBook(activeProject) ? () => openPicturePreview(activeProject) : undefined}
              onPhoneExport={phone ? () => setPhoneExport({ id: activeProject.id }) : undefined}
              onSaveVaultCharacter={handleSaveVaultCharacter}
              onExportSaved={handleExportSaved}
            />
              )
          ) : (
            <ProjectEditor 
              key={activeProject.id}
              project={activeProject} 
              onPatchProject={handlePatchProject}
              onBack={handleBackToDashboard}
              onStartGeneration={(style, chapterNumber, asSample) => startBookGeneration(activeProject.id, style, chapterNumber, asSample)}
              isGeneratingGlobal={generatingProjectId === activeProject.id}
              isGenerationBusy={generatingProjectId !== null}
              navigationGuard={manuscriptNavigationRef}
              onOpenSalesReel={() => setVideoProjectId(activeProject.id)}
              phoneChapterPositions={phoneChapterPositions.current}
              onPhoneExport={phone ? () => setPhoneExport({ id: activeProject.id }) : undefined}
              user={user}
              onOpenModels={() => setIsModelModalOpen(true)}
              onExportSaved={handleExportSaved}
            />
          )
        ) : (
          <Dashboard 
            projects={projects} 
            vaultCharacters={vaultCharacters}
            cloudExports={cloudExports}
            user={user}
            onCreateProject={handleCreateProject}
            onCreateChildrensProject={handleCreateChildrensProject}
            onOpenAgent={() => { setIsAgentOpen(true); setIsFocusedTask(true); }}
            onCreateFromTrend={handleCreateProjectFromTrend}
            onImportProject={handleImportProject}
            onSelectProject={handleSelectProject}
            onPreviewPictureBook={openPicturePreview}
            onPhoneExport={phone ? (project) => setPhoneExport({ id: project.id }) : undefined}
            onRenameProject={(id, title) => handlePatchProject(id, (latest) => ({
              ...latest,
              title,
              outline: latest.outline ? { ...latest.outline, title } : null,
            }))}
            onDeleteProject={handleDeleteProject}
            driveRemovalPending={driveRemovalNotices.some((notice) => notice.status === 'pending')}
            driveRemovalFeedback={user && driveRemovalNotices.length > 0 ? (restoreFocus) => driveRemovalNotices.map((notice) => {
              const key = driveRemovalKey(notice);
              return (
                <div key={key} className={'library-feedback flex-wrap library-feedback-' + notice.status}>
                  <p className="min-w-0 flex-1 break-words" role={notice.status === 'error' ? 'alert' : 'status'}>
                    {driveRemovalMessage(notice)}
                  </p>
                  {notice.status !== 'pending' && (
                    <div className="flex flex-wrap gap-2">
                      {notice.status === 'error' && (
                        <button type="button" className="library-secondary" onClick={() => {
                          void runDriveRemoval(user, notice);
                          restoreFocus();
                        }} aria-label={'Retry removal of ' + notice.label}>Retry</button>
                      )}
                      <button type="button" className="lore-icon-button" onClick={() => {
                        dismissDriveRemoval(key);
                        restoreFocus();
                      }} aria-label={'Dismiss removal notice for ' + notice.label}>
                        <X size={16} aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </div>
              );
            }) : undefined}
            onCreateSequel={handleCreateSequel}
            onSyncProjects={handleSyncProjects}
            onSyncCharacters={handleSyncCharacters}
            onSyncExports={handleSyncExports}
            onExportSaved={handleExportSaved}
            onDeleteExport={handleDeleteExport}
            onSaveVaultCharacter={handleSaveVaultCharacter}
            onDeleteVaultCharacter={handleDeleteVaultCharacter}
            onDuplicateVaultCharacter={handleDuplicateVaultCharacter}
            onToggleLockVaultCharacter={handleToggleLockVaultCharacter}
            onLogout={handleLogout}
            onOpenModels={() => { setIsModelModalOpen(true); setIsFocusedTask(true); }}
            generatingProjectId={generatingProjectId}
            mobileLibraryPosition={mobileLibraryPosition}
            isFocusedTask={isFocusedTask}
          />
        )
      )}
      {user && readyPicture && !previewPicture && (
        <aside className="picture-book-ready" aria-label="Book complete">
          <div role="status"><strong>Your book is ready!</strong><p>{readyPicture.title}</p></div>
          <button type="button" className="library-primary" onClick={() => openPicturePreview(readyPicture)}><Play size={16} aria-hidden="true" /> Preview Book</button>
          <button type="button" className="lore-icon-button" aria-label="Dismiss completion" onClick={() => setReadyPictureId(null)}><X size={17} aria-hidden="true" /></button>
        </aside>
      )}
      {user && previewPicture && (
        <PictureBookReader
          key={previewPicture.id}
          project={previewPicture}
          user={user}
          onClose={() => setPreviewPictureId(null)}
          onEdit={(pageId) => openPictureEditor(previewPicture, pageId)}
          onPhoneExport={phone ? (downloadProof) => setPhoneExport({ id: previewPicture.id, downloadProof }) : undefined}
          onExportSaved={handleExportSaved}
        />
      )}
      {user && phoneExport && exportingBook && (
        <BookExportSheet project={exportingBook} user={user} downloadProof={phoneExport.downloadProof}
          onClose={() => setPhoneExport(null)} onVideo={() => setVideoProjectId(exportingBook.id)} onExportSaved={handleExportSaved} />
      )}
      {user && videoBook && (videoBook.bookType === 'childrens' ? (
        <CartoonMovieStudio key={videoBook.id} project={videoBook}
          user={user} onExportSaved={handleExportSaved} onClose={() => setVideoProjectId(null)}
          onVoiceChange={(voice) => handlePatchProject(videoBook.id, (latest) => ({ ...latest, audioVoice: voice }))} />
      ) : (
        <ManuscriptReelStudio key={videoBook.id}
          project={{ ...videoBook, authorName: videoBook.authorName ?? getUserDefaultAuthorName(user) }}
          user={user} onExportSaved={handleExportSaved} onClose={() => setVideoProjectId(null)} />
      ))}
      {user && (
        <BookAgentChat
          open={isAgentOpen}
          onClose={() => setIsAgentOpen(false)}
          onBuild={buildBookFromAgent}
          onOpenProject={handleOpenAgentProject}
        />
      )}
    </>
  );
};

export default App;
