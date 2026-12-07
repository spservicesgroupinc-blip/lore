import {
  BookProject,
  CloudExportCategory,
  CloudExportRecord,
  SignupProfile,
  SyncedUserSettings,
  User,
  VaultCharacter,
} from '../types';

export const BACKEND_URL: string =
  'https://script.google.com/macros/s/AKfycbzDlZQ_kZyAm2ecygjL9_UMA-VH7BJEyLiNlAHmib79LHSj7dj6pOaFZbdZFA0XfVgt/exec';

// Payloads larger than ~2.4 MB automatically use multi-chunk upload so heavy illustrated
// books, KDP interior PDFs, and animated videos never hit Apps Script POST limits.
const DIRECT_PAYLOAD_CHAR_LIMIT = 2_400_000;
const CHUNK_CHAR_SIZE = 1_800_000;
const MAX_CHUNK_COUNT = 60; // Keep in sync with MAX_CHUNK_COUNT in code.gs
// Keep in sync with MAX_EXPORT_BYTES (28 MB decoded) in code.gs. Base64 expands by 4/3.
const MAX_EXPORT_DECODED_BYTES = 28 * 1024 * 1024;
const MAX_UPLOAD_BASE64_CHARS = Math.floor((MAX_EXPORT_DECODED_BYTES * 4) / 3);

/**
 * Returns the author display name stored on the user's account
 * (prefers Pen Name if set, otherwise Full Name, falling back to empty string).
 */
export function getUserDefaultAuthorName(user?: User): string {
  if (!user) return '';
  return (user.penName?.trim() || user.fullName?.trim() || '').trim();
}

export function isSafeDriveUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to encode file for Drive backup.'));
    reader.readAsDataURL(blob);
  });
}

export async function jsPdfToBase64(doc: { output: (type: 'blob') => Blob }): Promise<string> {
  const blob = doc.output('blob');
  return blobToBase64(blob);
}

export function stripDataUriPrefix(dataUriOrBase64: string): string {
  const trimmed = String(dataUriOrBase64 || '').trim();
  const commaIdx = trimmed.indexOf(',');
  if (trimmed.startsWith('data:') && commaIdx !== -1) {
    return trimmed.slice(commaIdx + 1);
  }
  return trimmed;
}

const getAuthPayload = (user: User) => ({
  folderId: user.folderId,
  username: user.username,
  sessionToken: user.sessionToken || '',
});

const getEndpointUrl = (user: User) => user.backendUrl || BACKEND_URL;

const isUnsupportedActionError = (err: unknown): boolean => {
  const msg = String((err as any)?.message || err || '').toLowerCase();
  return msg.includes('invalid action');
};

async function postToAppsScript(url: string, payload: Record<string, any>): Promise<any> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      redirect: 'follow',
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error(
      'Could not reach the Google Apps Script backend. Check your connection and try again.'
    );
  }

  const raw = await response.text();

  if (!response.ok) {
    throw new Error(`Cloud backend returned HTTP ${response.status}.`);
  }

  let data: any;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    if (/^\s*</.test(raw)) {
      throw new Error(
        'Google returned a web page instead of the Drive API. Redeploy the Apps Script Web App with access set to "Anyone" and use the /exec URL.'
      );
    }
    throw new Error('Could not parse response from Google Apps Script backend.');
  }

  if (!data || typeof data !== 'object') {
    throw new Error('Google Apps Script backend returned an empty response.');
  }

  if (data.status === 'error') {
    throw new Error(data.message || 'Cloud request failed.');
  }

  return data;
}

async function removeDriveItem(url: string, payload: Record<string, unknown>): Promise<void> {
  const result = await postToAppsScript(url, payload);
  if (result?.status !== 'success') {
    throw new Error('Google Drive did not confirm the removal.');
  }
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      results[idx] = await fn(items[idx]);
    }
  }

  const workers = Array.from(
    { length: Math.min(Math.max(1, concurrency), items.length) },
    () => worker()
  );
  await Promise.all(workers);
  return results;
}

async function uploadChunked(
  user: User,
  payloadString: string,
  meta: {
    target: 'project' | 'character' | 'export';
    fileName?: string;
    mimeType?: string;
    category?: CloudExportCategory;
    projectId?: string;
    projectTitle?: string;
  }
): Promise<any> {
  const url = getEndpointUrl(user);
  const auth = getAuthPayload(user);
  const totalChunks = Math.ceil(payloadString.length / CHUNK_CHAR_SIZE);

  if (totalChunks > MAX_CHUNK_COUNT) {
    throw new Error(
      `This backup is too large to sync (${totalChunks} chunks; the Drive backend accepts up to ${MAX_CHUNK_COUNT}).`
    );
  }

  const initRes = await postToAppsScript(url, {
    action: 'uploadInit',
    ...auth,
    target: meta.target,
    totalChunks,
    fileName: meta.fileName || '',
    mimeType: meta.mimeType || '',
    category: meta.category || '',
    projectId: meta.projectId || '',
    projectTitle: meta.projectTitle || '',
  });

  const uploadId: string = initRes.uploadId;
  if (!uploadId) {
    throw new Error('Drive backend did not return an upload session ID.');
  }

  try {
    for (let i = 0; i < totalChunks; i++) {
      const start = i * CHUNK_CHAR_SIZE;
      const chunkData = payloadString.slice(start, start + CHUNK_CHAR_SIZE);
      await postToAppsScript(url, {
        action: 'uploadChunk',
        ...auth,
        uploadId,
        chunkIndex: i,
        chunkData,
      });
    }

    return await postToAppsScript(url, {
      action: 'uploadComplete',
      ...auth,
      uploadId,
    });
  } catch (err) {
    // Best-effort cleanup of temp chunk folder on Drive
    postToAppsScript(url, {
      action: 'uploadAbort',
      ...auth,
      uploadId,
    }).catch(() => {});
    throw err;
  }
}

export interface SaveExportFileInput {
  fileName: string;
  mimeType: string;
  base64Data: string;
  category: CloudExportCategory;
  projectId?: string;
  projectTitle?: string;
}

export const CloudService = {
  async login(backendUrl: string, username: string, password: string): Promise<User> {
    const cleanUrl = (backendUrl || BACKEND_URL).trim();
    const data = await postToAppsScript(cleanUrl, {
      action: 'login',
      username,
      password,
    });

    return {
      username: data.username || username,
      folderId: data.folderId,
      backendUrl: cleanUrl,
      fullName: data.fullName || '',
      penName: data.penName || '',
      email: data.email || '',
      sessionToken: data.sessionToken || '',
    };
  },

  async signup(
    backendUrl: string,
    username: string,
    password: string,
    profile: SignupProfile
  ): Promise<User> {
    const cleanUrl = (backendUrl || BACKEND_URL).trim();
    const data = await postToAppsScript(cleanUrl, {
      action: 'signup',
      username,
      password,
      fullName: profile.fullName.trim(),
      penName: (profile.penName || '').trim(),
      email: (profile.email || '').trim(),
    });

    return {
      username: data.username || username,
      folderId: data.folderId,
      backendUrl: cleanUrl,
      fullName: data.fullName ?? profile.fullName.trim(),
      penName: data.penName ?? (profile.penName || '').trim(),
      email: data.email ?? (profile.email || '').trim(),
      sessionToken: data.sessionToken || '',
    };
  },

  // --- Full Book Projects Sync (all details, auto-chunked when large) ---

  async syncUp(user: User, project: BookProject): Promise<void> {
    const url = getEndpointUrl(user);
    const serialized = JSON.stringify(project);

    if (serialized.length > DIRECT_PAYLOAD_CHAR_LIMIT) {
      try {
        await uploadChunked(user, serialized, {
          target: 'project',
          projectId: project.id,
          projectTitle: project.title,
        });
        return;
      } catch (err) {
        if (!isUnsupportedActionError(err)) {
          throw err;
        }
        // Fallback to legacy single-request syncUp if user hasn't redeployed v3.0 code.gs yet
      }
    }

    await postToAppsScript(url, {
      action: 'syncUp',
      ...getAuthPayload(user),
      project,
    });
  },

  async syncDown(user: User): Promise<BookProject[]> {
    const url = getEndpointUrl(user);
    const auth = getAuthPayload(user);

    // Prefer scalable listProjects + per-book loadProject so large illustrated libraries
    // never hit Apps Script's response size limit.
    try {
      const listData = await postToAppsScript(url, {
        action: 'listProjects',
        ...auth,
      });

      const entries: Array<{ id: string }> = Array.isArray(listData.projects)
        ? listData.projects
        : [];
      if (entries.length === 0) return [];

      const loaded = await mapWithConcurrency(entries, 3, async (entry) => {
        try {
          const single = await postToAppsScript(url, {
            action: 'loadProject',
            ...auth,
            projectId: entry.id,
          });
          return (single.project as BookProject) || null;
        } catch (itemErr) {
          console.warn(`Could not load project ${entry.id} from Drive:`, itemErr);
          return null;
        }
      });

      return loaded.filter((p): p is BookProject => Boolean(p && p.id));
    } catch (err) {
      if (!isUnsupportedActionError(err)) {
        throw err;
      }
    }

    // Legacy fallback for older Apps Script deployments
    const data = await postToAppsScript(url, {
      action: 'syncDown',
      ...auth,
    });
    return Array.isArray(data.projects) ? data.projects : [];
  },

  async deleteProject(user: User, projectId: string): Promise<void> {
    const url = getEndpointUrl(user);
    await removeDriveItem(url, {
      action: 'deleteProject',
      ...getAuthPayload(user),
      projectId,
    });
  },

  // --- Account-Wide Character Vault Sync (all fields + turnaround sheet) ---

  async syncCharacterUp(user: User, character: VaultCharacter): Promise<void> {
    const url = getEndpointUrl(user);
    const serialized = JSON.stringify(character);

    if (serialized.length > DIRECT_PAYLOAD_CHAR_LIMIT) {
      try {
        await uploadChunked(user, serialized, {
          target: 'character',
          fileName: character.name,
        });
        return;
      } catch (err) {
        if (!isUnsupportedActionError(err)) {
          throw err;
        }
      }
    }

    try {
      await postToAppsScript(url, {
        action: 'saveCharacter',
        ...getAuthPayload(user),
        character,
      });
    } catch (err) {
      if (isUnsupportedActionError(err)) {
        console.warn('Character Vault Drive sync skipped until updated code.gs is deployed.');
        return;
      }
      throw err;
    }
  },

  async syncCharactersDown(user: User): Promise<VaultCharacter[]> {
    const url = getEndpointUrl(user);
    const auth = getAuthPayload(user);

    // Prefer scalable listCharacters + loadCharacter for heavy turnaround/photo sheets
    try {
      const listData = await postToAppsScript(url, {
        action: 'listCharacters',
        ...auth,
      });
      const entries: Array<{ id: string }> = Array.isArray(listData.characters)
        ? listData.characters
        : [];
      if (entries.length === 0) return [];

      const loaded = await mapWithConcurrency(entries, 3, async (entry) => {
        try {
          const single = await postToAppsScript(url, {
            action: 'loadCharacter',
            ...auth,
            characterId: entry.id,
          });
          return (single.character as VaultCharacter) || null;
        } catch (itemErr) {
          console.warn(`Could not load character ${entry.id} from Drive:`, itemErr);
          return null;
        }
      });

      return loaded.filter((c): c is VaultCharacter => Boolean(c && c.id));
    } catch (err) {
      if (!isUnsupportedActionError(err)) {
        throw err;
      }
    }

    // Fallback to batch loadCharacters
    try {
      const data = await postToAppsScript(url, {
        action: 'loadCharacters',
        ...auth,
      });
      return Array.isArray(data.characters) ? data.characters : [];
    } catch (err) {
      if (isUnsupportedActionError(err)) {
        return [];
      }
      throw err;
    }
  },

  async deleteCharacter(user: User, characterId: string): Promise<void> {
    const url = getEndpointUrl(user);
    await removeDriveItem(url, {
      action: 'deleteCharacter',
      ...getAuthPayload(user),
      characterId,
    });
  },

  // --- Exported Deliverables Backup (PDFs, Covers, DOCX, Videos, Google Docs) ---

  async saveExportFile(
    user: User,
    input: SaveExportFileInput
  ): Promise<CloudExportRecord | null> {
    const url = getEndpointUrl(user);
    const cleanBase64 = stripDataUriPrefix(input.base64Data);
    if (!cleanBase64) return null;

    if (cleanBase64.length > MAX_UPLOAD_BASE64_CHARS) {
      console.warn(
        `Export "${input.fileName}" exceeds the 28 MB Drive sync cap; kept locally only.`
      );
      return null;
    }

    try {
      if (cleanBase64.length > DIRECT_PAYLOAD_CHAR_LIMIT) {
        const res = await uploadChunked(user, cleanBase64, {
          target: 'export',
          fileName: input.fileName,
          mimeType: input.mimeType,
          category: input.category,
          projectId: input.projectId,
          projectTitle: input.projectTitle,
        });
        return (res.export as CloudExportRecord) || null;
      }

      const res = await postToAppsScript(url, {
        action: 'saveExportFile',
        ...getAuthPayload(user),
        fileName: input.fileName,
        mimeType: input.mimeType,
        base64Data: cleanBase64,
        category: input.category,
        projectId: input.projectId || '',
        projectTitle: input.projectTitle || '',
      });
      return (res.export as CloudExportRecord) || null;
    } catch (err) {
      if (isUnsupportedActionError(err)) {
        console.warn(
          'Drive export backup skipped until updated code.gs (v3.0) is deployed.'
        );
        return null;
      }
      console.warn(`Could not back up export "${input.fileName}" to Drive:`, err);
      return null;
    }
  },

  async listExports(user: User): Promise<CloudExportRecord[]> {
    const url = getEndpointUrl(user);
    try {
      const data = await postToAppsScript(url, {
        action: 'listExports',
        ...getAuthPayload(user),
      });
      return Array.isArray(data.exports) ? data.exports : [];
    } catch (err) {
      if (isUnsupportedActionError(err)) {
        return [];
      }
      throw err;
    }
  },

  async deleteExport(user: User, fileId: string): Promise<void> {
    const url = getEndpointUrl(user);
    await removeDriveItem(url, {
      action: 'deleteExport',
      ...getAuthPayload(user),
      fileId,
    });
  },

  // --- User Settings & AI Model Preferences ---

  async saveUserSettings(user: User, settings: SyncedUserSettings): Promise<void> {
    const url = getEndpointUrl(user);
    try {
      await postToAppsScript(url, {
        action: 'saveUserSettings',
        ...getAuthPayload(user),
        settings,
      });
    } catch (err) {
      if (isUnsupportedActionError(err)) {
        return;
      }
      console.warn('Could not sync user settings to Drive:', err);
    }
  },

  async loadUserSettings(user: User): Promise<SyncedUserSettings | null> {
    const url = getEndpointUrl(user);
    try {
      const data = await postToAppsScript(url, {
        action: 'loadUserSettings',
        ...getAuthPayload(user),
      });
      return (data.settings as SyncedUserSettings) || null;
    } catch (err) {
      if (isUnsupportedActionError(err)) {
        return null;
      }
      console.warn('Could not load user settings from Drive:', err);
      return null;
    }
  },

  // --- Google Docs Export ---

  async exportToDocWithRecord(
    user: User,
    title: string,
    description: string,
    chapters: { chapterNumber: number; title: string; content: string }[],
    authorName?: string,
    projectId?: string
  ): Promise<{ url: string; exportRecord: CloudExportRecord | null }> {
    const url = getEndpointUrl(user);
    const data = await postToAppsScript(url, {
      action: 'exportDoc',
      ...getAuthPayload(user),
      title,
      authorName: (authorName ?? getUserDefaultAuthorName(user)).trim(),
      description,
      chapters,
      projectId: projectId || '',
    });
    return {
      url: data.url,
      exportRecord: (data.export as CloudExportRecord) || null,
    };
  },

  async exportToDoc(
    user: User,
    title: string,
    description: string,
    chapters: { chapterNumber: number; title: string; content: string }[],
    authorName?: string,
    projectId?: string
  ): Promise<string> {
    const res = await this.exportToDocWithRecord(
      user,
      title,
      description,
      chapters,
      authorName,
      projectId
    );
    return res.url;
  },
};
