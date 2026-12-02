import { BookProject, CloudExportRecord, User, VaultCharacter } from '../types';

const DB_PREFIX = 'LoreDB_user_';
const STORE_PROJECTS = 'projects';
const STORE_SETTINGS = 'settings';
const STORE_CHARACTERS = 'characters';
const VERSION = 2;

/**
 * Produces a deterministic, filesystem-safe IndexedDB namespace unique to one user account
 * so two accounts signed into the same browser can never see or overwrite each other's books
 * or saved Character Vault profiles.
 */
export function getUserStorageKey(
  user?: Pick<User, 'username' | 'folderId'>
): string | null {
  if (!user || !user.username) return null;
  const cleanUser = user.username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '_');
  const cleanFolder = (user.folderId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleanUser) return null;
  return cleanFolder ? `${cleanUser}__${cleanFolder}` : cleanUser;
}

const initUserDB = (userKey: string): Promise<IDBDatabase> => {
  return new Promise((resolve, reject) => {
    const dbName = `${DB_PREFIX}${userKey}`;
    const request = indexedDB.open(dbName, VERSION);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
        db.createObjectStore(STORE_SETTINGS);
      }
      if (!db.objectStoreNames.contains(STORE_CHARACTERS)) {
        db.createObjectStore(STORE_CHARACTERS, { keyPath: 'id' });
      }
    };
  });
};

export const StorageService = {
  async getAllProjects(userKey: string): Promise<BookProject[]> {
    if (!userKey) return [];
    const db = await initUserDB(userKey);
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECTS, 'readonly');
      const store = tx.objectStore(STORE_PROJECTS);
      const request = store.getAll();
      request.onsuccess = () => {
        db.close();
        resolve(request.result || []);
      };
      request.onerror = () => {
        db.close();
        reject(request.error);
      };
    });
  },

  async saveAllProjects(userKey: string, projects: BookProject[]): Promise<void> {
    if (!userKey) return;
    const db = await initUserDB(userKey);
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECTS, 'readwrite');
      const store = tx.objectStore(STORE_PROJECTS);

      const clearReq = store.clear();
      clearReq.onsuccess = () => {
        projects.forEach((p) => store.put(p));
      };

      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  },

  async getProject(userKey: string, projectId: string): Promise<BookProject | undefined> {
    const db = await initUserDB(userKey);
    return new Promise((resolve, reject) => {
      const request = db.transaction(STORE_PROJECTS, 'readonly').objectStore(STORE_PROJECTS).get(projectId);
      request.onsuccess = () => { db.close(); resolve(request.result); };
      request.onerror = () => { db.close(); reject(request.error); };
    });
  },

  async saveProjectCheckpoint(userKey: string, project: BookProject): Promise<void> {
    const db = await initUserDB(userKey);
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECTS, 'readwrite');
      tx.objectStore(STORE_PROJECTS).put(project);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    });
  },

  async getAllCharacters(userKey: string): Promise<VaultCharacter[]> {
    if (!userKey) return [];
    const db = await initUserDB(userKey);
    return new Promise((resolve, reject) => {
      if (!db.objectStoreNames.contains(STORE_CHARACTERS)) {
        db.close();
        resolve([]);
        return;
      }
      const tx = db.transaction(STORE_CHARACTERS, 'readonly');
      const store = tx.objectStore(STORE_CHARACTERS);
      const request = store.getAll();
      request.onsuccess = () => {
        db.close();
        resolve(request.result || []);
      };
      request.onerror = () => {
        db.close();
        reject(request.error);
      };
    });
  },

  async saveAllCharacters(userKey: string, characters: VaultCharacter[]): Promise<void> {
    if (!userKey) return;
    const db = await initUserDB(userKey);
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_CHARACTERS, 'readwrite');
      const store = tx.objectStore(STORE_CHARACTERS);

      const clearReq = store.clear();
      clearReq.onsuccess = () => {
        characters.forEach((c) => store.put(c));
      };

      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  },

  async getActiveProjectId(userKey: string): Promise<string | null> {
    if (!userKey) return null;
    const db = await initUserDB(userKey);
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_SETTINGS, 'readonly');
      const store = tx.objectStore(STORE_SETTINGS);
      const request = store.get('activeProjectId');
      request.onsuccess = () => {
        db.close();
        resolve(request.result || null);
      };
      request.onerror = () => {
        db.close();
        resolve(null);
      };
    });
  },

  async saveActiveProjectId(userKey: string, id: string | null): Promise<void> {
    if (!userKey) return;
    const db = await initUserDB(userKey);
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_SETTINGS, 'readwrite');
      const store = tx.objectStore(STORE_SETTINGS);
      if (id) store.put(id, 'activeProjectId');
      else store.delete('activeProjectId');
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  },

  async getCloudExports(userKey: string): Promise<CloudExportRecord[]> {
    if (!userKey) return [];
    const db = await initUserDB(userKey);
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_SETTINGS, 'readonly');
      const store = tx.objectStore(STORE_SETTINGS);
      const request = store.get('cloudExports');
      request.onsuccess = () => {
        db.close();
        resolve(Array.isArray(request.result) ? request.result : []);
      };
      request.onerror = () => {
        db.close();
        resolve([]);
      };
    });
  },

  async saveCloudExports(userKey: string, exportsList: CloudExportRecord[]): Promise<void> {
    if (!userKey) return;
    const db = await initUserDB(userKey);
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_SETTINGS, 'readwrite');
      const store = tx.objectStore(STORE_SETTINGS);
      store.put(exportsList, 'cloudExports');
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  },
};
