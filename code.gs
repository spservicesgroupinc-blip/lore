/**
 * ============================================================================
 * LORE CLOUD — COMPLETE GOOGLE APPS SCRIPT BACKEND (Code.gs)
 * ============================================================================
 * Version 3.1 — Hardened Auth, Caching, Atomic Writes & Reliability Fixes
 *
 * CLIENT NOTE (services/cloud.ts):
 *  - Send POST requests with header: { "Content-Type": "text/plain;charset=utf-8" }
 *    and { redirect: "follow" } to avoid Apps Script CORS preflight failures.
 *  - Include `username`, `folderId`, and `sessionToken` on all authenticated calls.
 *  - After saving this file, run `setup()` once, then Deploy -> Manage deployments
 *    -> Edit -> Version: "New version" -> Deploy.
 * ============================================================================
 */

const SCRIPT_PROP = PropertiesService.getScriptProperties();
const SCRIPT_CACHE = CacheService.getScriptCache();

const SHEET_NAME = "LoreUsers";
const PROP_SS_ID = "DB_SS_ID";
const PROP_ACCOUNTS_ROOT_ID = "ACCOUNTS_ROOT_FOLDER_ID";
const DATABASE_NAME = "Lore_App_Database";
const ACCOUNTS_ROOT_FOLDER_NAME = "Lore_Cloud_Accounts";

const SUBFOLDER_BOOKS = "Books";
const SUBFOLDER_CHARACTERS = "Characters";
const SUBFOLDER_EXPORTS = "Exports";
const SUBFOLDER_SETTINGS = "Settings";
const EXPORTS_MANIFEST_FILE = "lore_exports_manifest.json";
const USER_SETTINGS_FILE = "lore_user_settings.json";
const CHUNK_TEMP_PREFIX = "_lore_tmp_";

// Safety caps tuned for Apps Script V8 heap & response limits
const MAX_EXPORT_BYTES = 28 * 1024 * 1024;       // Safe decoded binary cap (~37 MB base64)
const MAX_CHUNK_COUNT = 60;
const MAX_SYNC_DOWN_BYTES = 12 * 1024 * 1024;    // Safe multi-project batch JSON cap
const MAX_SINGLE_SYNC_BYTES = 20 * 1024 * 1024;  // Max single project included in syncDown
const MAX_ACTIVE_SESSIONS = 5;                   // Concurrent devices/tabs per author
const AUTH_CACHE_TTL_SEC = 600;                  // 10 min auth cache
const SUBFOLDER_CACHE_TTL_SEC = 1800;            // 30 min subfolder ID cache
const PBKDF_ITERATIONS = 1000;                   // Iterated SHA-256 rounds

// Security & Sharing switches
// Set false ONLY temporarily if an older client build does not yet send sessionToken
const REQUIRE_SESSION_TOKEN = true;
// Set true if authors open export Google Drive URLs directly in their browser;
// keep false and use `downloadExport` action for strictly private files.
const MAKE_EXPORTS_LINK_SHARED = true;

const ALLOWED_EXPORT_MIME_TYPES = {
  "application/pdf": true,
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": true,
  "image/png": true,
  "image/jpeg": true,
  "video/webm": true,
  "video/mp4": true,
  "application/json": true,
  "text/plain": true
};

const USER_HEADERS = [
  "Created",
  "Username",
  "PasswordHash",
  "FolderID",
  "FullName",
  "PenName",
  "Email",
  "SessionToken"
];

// Apps Script's script lock is not safely re-entrant. Track the lock for the
// current execution so helpers can skip a nested waitLock() when doPost()
// already holds it (for example, signup -> subfolder creation).
let heldScriptLock = null;

function acquireScriptLock(timeoutMs) {
  if (heldScriptLock) return null;
  const lock = LockService.getScriptLock();
  lock.waitLock(timeoutMs || 30000);
  heldScriptLock = lock;
  return lock;
}

function releaseScriptLock(lock) {
  if (!lock) return;
  heldScriptLock = null;
  try {
    lock.releaseLock();
  } catch (err) {}
}

// ============================================================================
// 1. DATABASE INITIALIZATION & WORKSPACE FOLDERS
// ============================================================================

function getDbSpreadsheet() {
  const cachedId = SCRIPT_PROP.getProperty(PROP_SS_ID);
  if (cachedId) {
    try {
      return SpreadsheetApp.openById(cachedId);
    } catch (err) {
      console.warn("Cached spreadsheet ID invalid; re-resolving.");
    }
  }

  try {
    const active = SpreadsheetApp.getActiveSpreadsheet();
    if (active) {
      SCRIPT_PROP.setProperty(PROP_SS_ID, active.getId());
      return active;
    }
  } catch (err) {}

  const lock = acquireScriptLock(30000);
  try {
    const recheckId = SCRIPT_PROP.getProperty(PROP_SS_ID);
    if (recheckId) {
      try {
        return SpreadsheetApp.openById(recheckId);
      } catch (err) {}
    }

    const existingFiles = DriveApp.getFilesByName(DATABASE_NAME);
    while (existingFiles.hasNext()) {
      const candidate = existingFiles.next();
      if (!candidate.isTrashed() && candidate.getMimeType() === MimeType.GOOGLE_SHEETS) {
        SCRIPT_PROP.setProperty(PROP_SS_ID, candidate.getId());
        return SpreadsheetApp.openById(candidate.getId());
      }
    }

    const newSS = SpreadsheetApp.create(DATABASE_NAME);
    SCRIPT_PROP.setProperty(PROP_SS_ID, newSS.getId());
    return newSS;
  } catch (err) {
    throw new Error("Fatal: Could not open or create database spreadsheet: " + err.message);
  } finally {
    releaseScriptLock(lock);
  }
}

function getAccountsRootFolder() {
  const cachedId = SCRIPT_PROP.getProperty(PROP_ACCOUNTS_ROOT_ID);
  if (cachedId) {
    try {
      const folder = DriveApp.getFolderById(cachedId);
      if (!folder.isTrashed()) return folder;
    } catch (err) {
      console.warn("Cached accounts root folder ID invalid; re-resolving.");
    }
  }

  const lock = acquireScriptLock(30000);
  try {
    const recheckId = SCRIPT_PROP.getProperty(PROP_ACCOUNTS_ROOT_ID);
    if (recheckId) {
      try {
        const f = DriveApp.getFolderById(recheckId);
        if (!f.isTrashed()) return f;
      } catch (err) {}
    }

    const existing = DriveApp.getFoldersByName(ACCOUNTS_ROOT_FOLDER_NAME);
    while (existing.hasNext()) {
      const candidate = existing.next();
      if (!candidate.isTrashed()) {
        SCRIPT_PROP.setProperty(PROP_ACCOUNTS_ROOT_ID, candidate.getId());
        return candidate;
      }
    }

    const created = DriveApp.createFolder(ACCOUNTS_ROOT_FOLDER_NAME);
    SCRIPT_PROP.setProperty(PROP_ACCOUNTS_ROOT_ID, created.getId());
    return created;
  } finally {
    releaseScriptLock(lock);
  }
}

function getOrCreateSubfolder(parentFolder, subfolderName) {
  const cleanName = sanitizeSubfolderName(subfolderName, "General");
  const iter = parentFolder.getFoldersByName(cleanName);
  while (iter.hasNext()) {
    const candidate = iter.next();
    if (!candidate.isTrashed()) return candidate;
  }

  // Lock only on creation miss to prevent parallel duplicate subfolders
  const lock = acquireScriptLock(15000);
  try {
    const retry = parentFolder.getFoldersByName(cleanName);
    while (retry.hasNext()) {
      const candidate = retry.next();
      if (!candidate.isTrashed()) return candidate;
    }
    return parentFolder.createFolder(cleanName);
  } finally {
    releaseScriptLock(lock);
  }
}

function ensureUserWorkspaceSubfolders(userFolder) {
  const userFolderId = userFolder.getId();
  const cacheKey = "sub_" + userFolderId;
  const cached = SCRIPT_CACHE.get(cacheKey);

  if (cached) {
    try {
      const ids = JSON.parse(cached);
      const books = DriveApp.getFolderById(ids.books);
      const characters = DriveApp.getFolderById(ids.characters);
      const exportsFolder = DriveApp.getFolderById(ids.exports);
      const settings = DriveApp.getFolderById(ids.settings);
      if (!books.isTrashed() && !characters.isTrashed() && !exportsFolder.isTrashed() && !settings.isTrashed()) {
        return { books: books, characters: characters, exports: exportsFolder, settings: settings };
      }
    } catch (err) {
      SCRIPT_CACHE.remove(cacheKey);
    }
  }

  const sub = {
    books: getOrCreateSubfolder(userFolder, SUBFOLDER_BOOKS),
    characters: getOrCreateSubfolder(userFolder, SUBFOLDER_CHARACTERS),
    exports: getOrCreateSubfolder(userFolder, SUBFOLDER_EXPORTS),
    settings: getOrCreateSubfolder(userFolder, SUBFOLDER_SETTINGS)
  };

  try {
    SCRIPT_CACHE.put(cacheKey, JSON.stringify({
      books: sub.books.getId(),
      characters: sub.characters.getId(),
      exports: sub.exports.getId(),
      settings: sub.settings.getId()
    }), SUBFOLDER_CACHE_TTL_SEC);
  } catch (err) {}

  return sub;
}

function createDedicatedUserFolder(username) {
  const accountsRoot = getAccountsRootFolder();
  const safeSlug = String(username || "author")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "_")
    .substring(0, 32) || "author";
  const uniqueSuffix = Utilities.getUuid().split("-")[0];
  const folderName = "Lore_Library_" + safeSlug + "_" + uniqueSuffix;
  const folder = accountsRoot.createFolder(folderName);
  ensureUserWorkspaceSubfolders(folder);
  return folder;
}

function ensureUsersSheet(doc) {
  let sheet = doc.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = doc.insertSheet(SHEET_NAME);
    sheet.appendRow(USER_HEADERS);
    sheet.getRange(1, 1, 1, USER_HEADERS.length).setFontWeight("bold");
    sheet.setFrozenRows(1);
    return sheet;
  }

  if (sheet.getLastRow() === 0) {
    sheet.appendRow(USER_HEADERS);
    sheet.getRange(1, 1, 1, USER_HEADERS.length).setFontWeight("bold");
    sheet.setFrozenRows(1);
    return sheet;
  }

  const lastCol = Math.max(sheet.getLastColumn(), 1);
  const existingHeaders = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  let updated = false;

  for (let i = 0; i < USER_HEADERS.length; i++) {
    const expected = USER_HEADERS[i];
    const current = existingHeaders[i] ? String(existingHeaders[i]).trim() : "";
    if (!current) {
      sheet.getRange(1, i + 1).setValue(expected);
      updated = true;
    }
  }

  if (updated) {
    sheet.getRange(1, 1, 1, USER_HEADERS.length).setFontWeight("bold");
    sheet.setFrozenRows(1);
  }

  return sheet;
}

function setup() {
  const doc = getDbSpreadsheet();
  const sheet = ensureUsersSheet(doc);
  const accountsRoot = getAccountsRootFolder();

  const tempDoc = DocumentApp.create("Lore_Setup_Permission_Check");
  DriveApp.getFileById(tempDoc.getId()).setTrashed(true);

  const summary = {
    status: "ready",
    version: "3.1",
    spreadsheetName: doc.getName(),
    spreadsheetId: doc.getId(),
    spreadsheetUrl: doc.getUrl(),
    sheetName: sheet.getName(),
    accountsRootFolder: accountsRoot.getName(),
    accountsRootFolderId: accountsRoot.getId(),
    columns: USER_HEADERS,
    registeredUsers: Math.max(0, sheet.getLastRow() - 1)
  };
  Logger.log("Lore Cloud Backend Setup Complete: " + JSON.stringify(summary));
  return summary;
}

// ============================================================================
// 2. SECURITY, SANITIZATION & SESSION HELPERS
// ============================================================================

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function normalizeUsername(username) {
  return String(username || "").trim().toLowerCase();
}

function sanitizeText(value, maxLen) {
  const clean = String(value || "").trim();
  return maxLen && clean.length > maxLen ? clean.substring(0, maxLen) : clean;
}

function sanitizeIdStrict(rawId) {
  return String(rawId || "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .substring(0, 80);
}

function sanitizeId(rawId, fallbackPrefix) {
  const clean = sanitizeIdStrict(rawId);
  if (clean) return clean;
  return (fallbackPrefix || "item") + "_" + Utilities.getUuid().replace(/-/g, "").substring(0, 12);
}

function sanitizeFilename(rawName, fallbackName) {
  const base = String(rawName || "")
    .replace(/[\\/:*?"<>|\u0000-\u001F]/g, "_")
    .replace(/\.\.+/g, ".")
    .replace(/\s+/g, " ")
    .trim()
    .substring(0, 120);
  return base || (fallbackName || "export_file");
}

function sanitizeSubfolderName(rawName, fallbackName) {
  const base = String(rawName || "")
    .replace(/[\\/:*?"<>|\u0000-\u001F]/g, " ")
    .replace(/\.\.+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .substring(0, 80);
  return base || (fallbackName || "General");
}

function computeSha256Hex(input) {
  const rawHash = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(input),
    Utilities.Charset.UTF_8
  );
  return rawHash.map(function (b) {
    const v = b < 0 ? b + 256 : b;
    return (v < 16 ? "0" : "") + v.toString(16);
  }).join("");
}

function computeIteratedSha256(salt, password, rounds) {
  let acc = salt + ":" + String(password);
  for (let i = 0; i < rounds; i++) {
    acc = computeSha256Hex(acc);
  }
  return acc;
}

function hashPasswordSalted(password) {
  const salt = Utilities.getUuid().replace(/-/g, "");
  const digest = computeIteratedSha256(salt, password, PBKDF_ITERATIONS);
  return "sha256i$" + PBKDF_ITERATIONS + "$" + salt + "$" + digest;
}

function verifyPassword(password, storedValue) {
  const candidate = String(password || "");
  const stored = String(storedValue || "");
  if (!stored) return false;

  if (stored.indexOf("sha256i$") === 0) {
    const parts = stored.split("$");
    if (parts.length !== 4) return false;
    const rounds = Number(parts[1]);
    if (!rounds || rounds < 1 || rounds > 50000) return false;
    const expected = computeIteratedSha256(parts[2], candidate, rounds);
    return constantTimeEqual(expected, parts[3]);
  }

  if (stored.indexOf("sha256$") === 0) {
    const parts = stored.split("$");
    if (parts.length !== 3) return false;
    const expected = computeSha256Hex(parts[1] + ":" + candidate);
    return constantTimeEqual(expected, parts[2]);
  }

  return constantTimeEqual(candidate, stored);
}

function constantTimeEqual(a, b) {
  const strA = String(a || "");
  const strB = String(b || "");
  if (strA.length !== strB.length) return false;
  let diff = 0;
  for (let i = 0; i < strA.length; i++) {
    diff |= strA.charCodeAt(i) ^ strB.charCodeAt(i);
  }
  return diff === 0;
}

function generateSessionToken() {
  return Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "");
}

function parseSessionTokens(cellValue) {
  const raw = String(cellValue || "").trim();
  if (!raw) return [];
  if (raw.charAt(0) === "[") {
    try {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        return arr.map(function (t) { return String(t || "").trim(); }).filter(Boolean);
      }
    } catch (err) {}
  }
  return [raw];
}

function hasMatchingSessionToken(cellValue, requestedToken) {
  if (!requestedToken) return false;
  const tokens = parseSessionTokens(cellValue);
  for (let i = 0; i < tokens.length; i++) {
    if (constantTimeEqual(tokens[i], requestedToken)) return true;
  }
  return false;
}

function addSessionToken(cellValue, newToken) {
  const tokens = parseSessionTokens(cellValue).filter(function (t) { return t !== newToken; });
  tokens.unshift(newToken);
  return JSON.stringify(tokens.slice(0, MAX_ACTIVE_SESSIONS));
}

function removeSessionToken(cellValue, tokenToRemove) {
  const tokens = parseSessionTokens(cellValue).filter(function (t) {
    return !constantTimeEqual(t, tokenToRemove);
  });
  return tokens.length > 0 ? JSON.stringify(tokens) : "";
}

function getAuthCacheKey(username, token) {
  return "auth_" + computeSha256Hex(username + "|" + token).substring(0, 40);
}

function getColumnMap(sheet) {
  const lastCol = Math.max(sheet.getLastColumn(), USER_HEADERS.length);
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  const map = {};
  for (let i = 0; i < headers.length; i++) {
    const key = String(headers[i] || "").trim().toLowerCase();
    if (key) map[key] = i;
  }
  return {
    created: map["created"] !== undefined ? map["created"] : 0,
    username: map["username"] !== undefined ? map["username"] : 1,
    password: map["passwordhash"] !== undefined ? map["passwordhash"] : (map["password"] !== undefined ? map["password"] : 2),
    folderId: map["folderid"] !== undefined ? map["folderid"] : 3,
    fullName: map["fullname"] !== undefined ? map["fullname"] : 4,
    penName: map["penname"] !== undefined ? map["penname"] : 5,
    email: map["email"] !== undefined ? map["email"] : 6,
    sessionToken: map["sessiontoken"] !== undefined ? map["sessiontoken"] : 7
  };
}

function isFolderOwnedByAnotherRow(rows, cols, folderId, excludeRowIndex) {
  if (!folderId) return false;
  for (let i = 1; i < rows.length; i++) {
    if (i === excludeRowIndex) continue;
    const otherFolderId = String(rows[i][cols.folderId] || "").trim();
    if (otherFolderId && otherFolderId === folderId) return true;
  }
  return false;
}

function isValidAccessibleFolder(folderId) {
  if (!folderId) return false;
  try {
    return !DriveApp.getFolderById(folderId).isTrashed();
  } catch (err) {
    return false;
  }
}

function isFileInsideFolder(file, ancestorFolderId) {
  if (!file || !ancestorFolderId) return false;
  const visited = {};
  const queue = [];

  try {
    const parents = file.getParents();
    while (parents.hasNext()) {
      queue.push({ folder: parents.next(), depth: 1 });
    }
  } catch (err) {
    return false;
  }

  while (queue.length > 0) {
    const item = queue.shift();
    if (!item || !item.folder) continue;
    const fid = item.folder.getId();
    if (fid === ancestorFolderId) return true;
    if (visited[fid] || item.depth >= 6) continue;
    visited[fid] = true;

    try {
      const nextParents = item.folder.getParents();
      while (nextParents.hasNext()) {
        queue.push({ folder: nextParents.next(), depth: item.depth + 1 });
      }
    } catch (err) {}
  }

  return false;
}

function resolveAuthorizedUserFolder(data) {
  const requestedFolderId = sanitizeText(data.folderId, 120);
  const requestedUsername = normalizeUsername(data.username);
  const requestedToken = sanitizeText(data.sessionToken, 128);

  // Fast path: check ScriptCache to avoid opening Google Sheets on every request/chunk
  if (requestedUsername && requestedToken) {
    const cacheKey = getAuthCacheKey(requestedUsername, requestedToken);
    const cachedFolderId = SCRIPT_CACHE.get(cacheKey);
    if (cachedFolderId) {
      if (requestedFolderId && requestedFolderId !== cachedFolderId) {
        throw new Error("Account folder mismatch. Please sign in again.");
      }
      try {
        const folder = DriveApp.getFolderById(cachedFolderId);
        if (!folder.isTrashed()) return folder;
      } catch (err) {
        SCRIPT_CACHE.remove(cacheKey);
      }
    }
  }

  const doc = getDbSpreadsheet();
  const sheet = ensureUsersSheet(doc);
  const cols = getColumnMap(sheet);
  const rows = sheet.getDataRange().getValues();

  if (requestedUsername) {
    for (let i = 1; i < rows.length; i++) {
      if (normalizeUsername(rows[i][cols.username]) === requestedUsername) {
        const storedFolderId = String(rows[i][cols.folderId] || "").trim();
        const storedTokens = rows[i][cols.sessionToken];
        const hasStoredTokens = parseSessionTokens(storedTokens).length > 0;

        if (REQUIRE_SESSION_TOKEN) {
          if (!requestedToken || !hasMatchingSessionToken(storedTokens, requestedToken)) {
            throw new Error("Session expired. Please sign in again.");
          }
        } else if (hasStoredTokens && requestedToken && !hasMatchingSessionToken(storedTokens, requestedToken)) {
          throw new Error("Session expired. Please sign in again.");
        }

        if (!storedFolderId || !isValidAccessibleFolder(storedFolderId)) {
          throw new Error("Account storage folder is unavailable. Please sign in again.");
        }

        if (requestedFolderId && requestedFolderId !== storedFolderId) {
          throw new Error("Account folder mismatch. Please sign in again.");
        }

        if (requestedToken) {
          try {
            SCRIPT_CACHE.put(
              getAuthCacheKey(requestedUsername, requestedToken),
              storedFolderId,
              AUTH_CACHE_TTL_SEC
            );
          } catch (err) {}
        }

        return DriveApp.getFolderById(storedFolderId);
      }
    }
    throw new Error("Account not found. Please sign in again.");
  }

  if (REQUIRE_SESSION_TOKEN) {
    throw new Error("Missing authentication credentials. Please sign in again.");
  }

  // Legacy fallback only when REQUIRE_SESSION_TOKEN === false
  if (!requestedFolderId) {
    throw new Error("Missing authentication credentials. Please sign in again.");
  }

  let matchCount = 0;
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][cols.folderId] || "").trim() === requestedFolderId) {
      matchCount++;
    }
  }
  if (matchCount !== 1 || !isValidAccessibleFolder(requestedFolderId)) {
    throw new Error("Unrecognized or shared folder. Please log out and sign in again.");
  }

  return DriveApp.getFolderById(requestedFolderId);
}

// ============================================================================
// 3. HTTP ENTRYPOINTS (doGet & doPost)
// ============================================================================

function doGet() {
  try {
    const doc = getDbSpreadsheet();
    ensureUsersSheet(doc);
    return jsonResponse({
      status: "ok",
      service: "Lore Cloud Backend",
      version: "3.1",
      capabilities: {
        books: true,
        perBookFetch: true,
        characters: true,
        exports: true,
        downloadExport: true,
        chunkedUploads: true,
        userSettings: true,
        googleDocsExport: true,
        multiDeviceSessions: true
      },
      security: {
        requireSessionToken: REQUIRE_SESSION_TOKEN,
        activeSessionsPerAuthor: MAX_ACTIVE_SESSIONS
      },
      databaseReady: true
    });
  } catch (err) {
    return jsonResponse({
      status: "error",
      message: "Backend not initialized: " + err.toString()
    });
  }
}

function parsePostPayload(e) {
  if (e && e.postData && e.postData.contents) {
    return JSON.parse(e.postData.contents);
  }
  if (e && e.parameter && e.parameter.payload) {
    return JSON.parse(e.parameter.payload);
  }
  throw new Error("Empty request body.");
}

function doPost(e) {
  let lock = null;
  try {
    const data = parsePostPayload(e);
    const action = data && data.action;
    if (!action) {
      return jsonResponse({ status: "error", message: "Missing action." });
    }

    if (action === "signup" || action === "login" || action === "logout") {
      lock = acquireScriptLock(30000);
      const doc = getDbSpreadsheet();
      if (action === "signup") return handleSignup(data, doc);
      if (action === "login") return handleLogin(data, doc);
      if (action === "logout") return handleLogout(data, doc);
    }

    const userFolder = resolveAuthorizedUserFolder(data);

    // --- Books ---
    if (action === "syncUp") return saveProject(userFolder, data.project);
    if (action === "syncDown") return loadProjects(userFolder);
    if (action === "listProjects") return listProjects(userFolder);
    if (action === "loadProject") return loadSingleProject(userFolder, data.projectId);
    if (action === "deleteProject") return deleteProject(userFolder, data.projectId);

    // --- Character Vault ---
    if (action === "saveCharacter") return saveCharacter(userFolder, data.character);
    if (action === "loadCharacters") return loadCharacters(userFolder);
    if (action === "listCharacters") return listCharacters(userFolder);
    if (action === "loadCharacter") return loadSingleCharacter(userFolder, data.characterId);
    if (action === "deleteCharacter") return deleteCharacter(userFolder, data.characterId);

    // --- Exported Deliverables ---
    if (action === "saveExportFile") return saveExportFile(userFolder, data);
    if (action === "listExports") return listExports(userFolder);
    if (action === "downloadExport") return downloadExport(userFolder, data.fileId);
    if (action === "deleteExport") return deleteExport(userFolder, data.fileId);
    if (action === "exportDoc") return exportToDoc(userFolder, data);

    // --- Chunked Large-File Uploads ---
    if (action === "uploadInit") return handleUploadInit(userFolder, data);
    if (action === "uploadChunk") return handleUploadChunk(userFolder, data);
    if (action === "uploadComplete") return handleUploadComplete(userFolder, data);
    if (action === "uploadAbort") return handleUploadAbort(userFolder, data);

    // --- User Settings ---
    if (action === "saveUserSettings") return saveUserSettings(userFolder, data.settings);
    if (action === "loadUserSettings") return loadUserSettings(userFolder);

    return jsonResponse({ status: "error", message: "Invalid action: " + action });
  } catch (err) {
    return jsonResponse({ status: "error", message: err.message || err.toString() });
  } finally {
    releaseScriptLock(lock);
  }
}

// ============================================================================
// 4. AUTHENTICATION & AUTHOR ACCOUNTS
// ============================================================================

function handleSignup(data, doc) {
  const sheet = ensureUsersSheet(doc);
  const cols = getColumnMap(sheet);
  const rows = sheet.getDataRange().getValues();

  const rawUsername = sanitizeText(data.username, 60);
  const cleanUsername = normalizeUsername(rawUsername);
  const password = String(data.password || "");
  const fullName = sanitizeText(data.fullName, 120);
  const penName = sanitizeText(data.penName, 120);
  const email = sanitizeText(data.email, 160);

  if (!cleanUsername || cleanUsername.length < 3) {
    return jsonResponse({ status: "error", message: "Username must be at least 3 characters." });
  }
  if (!password || password.length < 6) {
    return jsonResponse({ status: "error", message: "Password must be at least 6 characters." });
  }
  if (!fullName) {
    return jsonResponse({ status: "error", message: "Please enter your full name to create an author account." });
  }

  for (let i = 1; i < rows.length; i++) {
    if (normalizeUsername(rows[i][cols.username]) === cleanUsername) {
      return jsonResponse({ status: "error", message: "Username already taken" });
    }
  }

  const userFolder = createDedicatedUserFolder(cleanUsername);
  const folderId = userFolder.getId();
  const passwordHash = hashPasswordSalted(password);
  const sessionToken = generateSessionToken();
  const storedTokens = JSON.stringify([sessionToken]);

  const totalCols = Math.max(sheet.getLastColumn(), USER_HEADERS.length);
  const newRow = new Array(totalCols).fill("");
  newRow[cols.created] = new Date();
  newRow[cols.username] = rawUsername;
  newRow[cols.password] = passwordHash;
  newRow[cols.folderId] = folderId;
  newRow[cols.fullName] = fullName;
  newRow[cols.penName] = penName;
  newRow[cols.email] = email;
  newRow[cols.sessionToken] = storedTokens;

  // Write with explicit plain-text format on text columns to avoid formula/number coercion
  const nextRow = sheet.getLastRow() + 1;
  const range = sheet.getRange(nextRow, 1, 1, totalCols);
  if (totalCols > 1) {
    sheet.getRange(nextRow, 2, 1, totalCols - 1).setNumberFormat("@");
  }
  range.setValues([newRow]);

  try {
    SCRIPT_CACHE.put(getAuthCacheKey(cleanUsername, sessionToken), folderId, AUTH_CACHE_TTL_SEC);
  } catch (err) {}

  return jsonResponse({
    status: "success",
    username: rawUsername,
    folderId: folderId,
    fullName: fullName,
    penName: penName,
    email: email,
    sessionToken: sessionToken
  });
}

function handleLogin(data, doc) {
  const sheet = ensureUsersSheet(doc);
  const cols = getColumnMap(sheet);
  const rows = sheet.getDataRange().getValues();

  const cleanUsername = normalizeUsername(data.username);
  const password = String(data.password || "");

  if (!cleanUsername || !password) {
    return jsonResponse({ status: "error", message: "Username and password are required." });
  }

  for (let i = 1; i < rows.length; i++) {
    if (normalizeUsername(rows[i][cols.username]) === cleanUsername) {
      const storedPassword = rows[i][cols.password];
      if (!verifyPassword(password, storedPassword)) {
        return jsonResponse({ status: "error", message: "Invalid username or password" });
      }

      const rowNumber = i + 1;

      // Upgrade legacy plaintext or single-round SHA-256 hashes seamlessly
      if (String(storedPassword || "").indexOf("sha256i$") !== 0) {
        const pwdCell = sheet.getRange(rowNumber, cols.password + 1);
        pwdCell.setNumberFormat("@");
        pwdCell.setValue(hashPasswordSalted(password));
      }

      let folderId = String(rows[i][cols.folderId] || "").trim();
      const folderShared = isFolderOwnedByAnotherRow(rows, cols, folderId, i);
      const folderValid = isValidAccessibleFolder(folderId);

      if (!folderValid || folderShared) {
        const freshFolder = createDedicatedUserFolder(cleanUsername);
        folderId = freshFolder.getId();
        const folderCell = sheet.getRange(rowNumber, cols.folderId + 1);
        folderCell.setNumberFormat("@");
        folderCell.setValue(folderId);
      } else {
        try {
          ensureUserWorkspaceSubfolders(DriveApp.getFolderById(folderId));
        } catch (subErr) {}
      }

      const sessionToken = generateSessionToken();
      const updatedTokens = addSessionToken(rows[i][cols.sessionToken], sessionToken);
      const tokenCell = sheet.getRange(rowNumber, cols.sessionToken + 1);
      tokenCell.setNumberFormat("@");
      tokenCell.setValue(updatedTokens);

      try {
        SCRIPT_CACHE.put(getAuthCacheKey(cleanUsername, sessionToken), folderId, AUTH_CACHE_TTL_SEC);
      } catch (err) {}

      return jsonResponse({
        status: "success",
        username: String(rows[i][cols.username] || data.username),
        folderId: folderId,
        fullName: String(rows[i][cols.fullName] || ""),
        penName: String(rows[i][cols.penName] || ""),
        email: String(rows[i][cols.email] || ""),
        sessionToken: sessionToken
      });
    }
  }

  return jsonResponse({ status: "error", message: "Invalid username or password" });
}

function handleLogout(data, doc) {
  const cleanUsername = normalizeUsername(data.username);
  const requestedToken = sanitizeText(data.sessionToken, 128);
  if (!cleanUsername || !requestedToken) {
    return jsonResponse({ status: "success" });
  }

  SCRIPT_CACHE.remove(getAuthCacheKey(cleanUsername, requestedToken));

  const sheet = ensureUsersSheet(doc);
  const cols = getColumnMap(sheet);
  const rows = sheet.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (normalizeUsername(rows[i][cols.username]) === cleanUsername) {
      const updated = removeSessionToken(rows[i][cols.sessionToken], requestedToken);
      const tokenCell = sheet.getRange(i + 1, cols.sessionToken + 1);
      tokenCell.setNumberFormat("@");
      tokenCell.setValue(updated);
      break;
    }
  }

  return jsonResponse({ status: "success" });
}

// ============================================================================
// 5. ATOMIC FILE HELPERS & BOOK PROJECTS SYNC
// ============================================================================

function findNonTrashedFilesByName(folder, fileName) {
  const results = [];
  const iter = folder.getFilesByName(fileName);
  while (iter.hasNext()) {
    const f = iter.next();
    if (!f.isTrashed()) results.push(f);
  }
  return results;
}

/**
 * Atomic JSON write: creates the new file blob first, then trashes previous copies
 * only after the new file succeeds (prevents corruption & setContent size failures).
 */
function writeJsonFileAtomic(folder, fileName, jsonString) {
  const previousFiles = findNonTrashedFilesByName(folder, fileName);
  const blob = Utilities.newBlob(jsonString, "application/json", fileName);
  const created = folder.createFile(blob);

  for (let i = 0; i < previousFiles.length; i++) {
    if (previousFiles[i].getId() !== created.getId()) {
      try { previousFiles[i].setTrashed(true); } catch (err) {}
    }
  }
  return created;
}

function saveProjectData(userFolder, projectObj, rawJsonString) {
  if (!projectObj || !projectObj.id) {
    throw new Error("Invalid project payload.");
  }

  const sub = ensureUserWorkspaceSubfolders(userFolder);
  const safeId = sanitizeId(projectObj.id, "proj");
  const fileName = "lore_backup_" + safeId + ".json";
  const content = typeof rawJsonString === "string" ? rawJsonString : JSON.stringify(projectObj);

  writeJsonFileAtomic(sub.books, fileName, content);

  const legacyRootFiles = findNonTrashedFilesByName(userFolder, fileName);
  for (let i = 0; i < legacyRootFiles.length; i++) {
    try { legacyRootFiles[i].setTrashed(true); } catch (err) {}
  }

  return {
    status: "success",
    projectId: projectObj.id,
    bytes: content.length
  };
}

function saveProject(userFolder, projectObj) {
  return jsonResponse(saveProjectData(userFolder, projectObj));
}

function collectAllProjectFiles(userFolder) {
  const sub = ensureUserWorkspaceSubfolders(userFolder);
  const byName = {};

  const bookFiles = sub.books.getFiles();
  while (bookFiles.hasNext()) {
    const file = bookFiles.next();
    if (file.isTrashed()) continue;
    const name = file.getName();
    if (name.indexOf("lore_backup_") === 0 && name.slice(-5) === ".json") {
      if (!byName[name] || file.getLastUpdated().getTime() > byName[name].getLastUpdated().getTime()) {
        byName[name] = file;
      }
    }
  }

  const rootFiles = userFolder.getFiles();
  while (rootFiles.hasNext()) {
    const file = rootFiles.next();
    if (file.isTrashed()) continue;
    const name = file.getName();
    if (name.indexOf("lore_backup_") === 0 && name.slice(-5) === ".json") {
      if (!byName[name]) {
        try { file.moveTo(sub.books); } catch (moveErr) {}
        byName[name] = file;
      } else if (file.getLastUpdated().getTime() > byName[name].getLastUpdated().getTime()) {
        try {
          byName[name].setTrashed(true);
          file.moveTo(sub.books);
          byName[name] = file;
        } catch (moveErr) {}
      } else {
        try { file.setTrashed(true); } catch (trashErr) {}
      }
    }
  }

  return Object.keys(byName).map(function (k) { return byName[k]; });
}

function listProjects(userFolder) {
  const files = collectAllProjectFiles(userFolder);
  const items = [];

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const name = file.getName();
    const idFromName = name.slice("lore_backup_".length, -".json".length);
    items.push({
      id: idFromName,
      fileName: name,
      sizeBytes: file.getSize(),
      updatedAt: file.getLastUpdated().getTime()
    });
  }

  items.sort(function (a, b) {
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });

  return jsonResponse({ status: "success", projects: items });
}

function loadSingleProject(userFolder, projectId) {
  const safeId = sanitizeIdStrict(projectId);
  if (!safeId) {
    return jsonResponse({ status: "error", message: "Missing or invalid projectId." });
  }
  const sub = ensureUserWorkspaceSubfolders(userFolder);
  const fileName = "lore_backup_" + safeId + ".json";

  let matches = findNonTrashedFilesByName(sub.books, fileName);
  if (matches.length === 0) {
    matches = findNonTrashedFilesByName(userFolder, fileName);
  }
  if (matches.length === 0) {
    return jsonResponse({ status: "error", message: "Project not found in Drive." });
  }

  // Pick newest if duplicate exists
  matches.sort(function (a, b) {
    return b.getLastUpdated().getTime() - a.getLastUpdated().getTime();
  });

  const content = matches[0].getBlob().getDataAsString();
  return jsonResponse({ status: "success", project: JSON.parse(content) });
}

function loadProjects(userFolder) {
  const files = collectAllProjectFiles(userFolder);
  files.sort(function (a, b) {
    return b.getLastUpdated().getTime() - a.getLastUpdated().getTime();
  });

  const projects = [];
  const projectIndex = [];
  let totalBytes = 0;
  let truncated = false;

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const name = file.getName();
    const idFromName = name.slice("lore_backup_".length, -".json".length);
    const size = file.getSize();
    projectIndex.push({
      id: idFromName,
      sizeBytes: size,
      updatedAt: file.getLastUpdated().getTime()
    });

    // Never include a single project larger than MAX_SINGLE_SYNC_BYTES in bulk syncDown
    if (size > MAX_SINGLE_SYNC_BYTES) {
      truncated = true;
      continue;
    }
    if (totalBytes + size > MAX_SYNC_DOWN_BYTES && projects.length > 0) {
      truncated = true;
      continue;
    }

    try {
      const content = file.getBlob().getDataAsString();
      projects.push(JSON.parse(content));
      totalBytes += size;
    } catch (e) {
      console.warn("Skipped unreadable backup file: " + name);
    }
  }

  return jsonResponse({
    status: "success",
    projects: projects,
    truncated: truncated,
    projectIndex: projectIndex
  });
}

function deleteProject(userFolder, projectId) {
  const safeId = sanitizeIdStrict(projectId);
  if (!safeId) {
    return jsonResponse({ status: "error", message: "Missing or invalid projectId." });
  }
  const sub = ensureUserWorkspaceSubfolders(userFolder);
  const fileName = "lore_backup_" + safeId + ".json";

  const targets = findNonTrashedFilesByName(sub.books, fileName)
    .concat(findNonTrashedFilesByName(userFolder, fileName));
  for (let i = 0; i < targets.length; i++) {
    targets[i].setTrashed(true);
  }
  return jsonResponse({ status: "success" });
}

// ============================================================================
// 6. CHARACTER VAULT SYNC (Collision-Safe Turnaround Mirrors)
// ============================================================================

function getCharacterTurnaroundTag(safeId) {
  // Hash full ID so timestamp-prefixed IDs (e.g. char_1733...) never collide
  return "_Turnaround_" + computeSha256Hex(safeId).substring(0, 12) + ".";
}

function saveCharacterTurnaroundMirror(charactersFolder, characterObj, safeId) {
  const dataUri = characterObj && typeof characterObj.turnaroundSheetUrl === "string"
    ? characterObj.turnaroundSheetUrl
    : "";
  if (!dataUri) return;

  const match = dataUri.match(/^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return;

  const mimeType = match[1].toLowerCase();
  const ext = mimeType === "image/png" ? "png" : "jpg";
  const tag = getCharacterTurnaroundTag(safeId);
  const cleanCharName = sanitizeFilename(characterObj.name || "Character", "Character")
    .replace(/\s+/g, "_")
    .substring(0, 48);
  const imageFileName = cleanCharName + tag + ext;

  try {
    const cleanB64 = /\s/.test(match[2]) ? match[2].replace(/\s+/g, "") : match[2];
    const bytes = Utilities.base64Decode(cleanB64);
    if (!bytes || bytes.length === 0 || bytes.length > MAX_EXPORT_BYTES) return;

    // Create new mirror BEFORE trashing previous copies
    const existingToTrash = [];
    const allFiles = charactersFolder.getFiles();
    while (allFiles.hasNext()) {
      const f = allFiles.next();
      if (!f.isTrashed() && f.getName().indexOf(tag) !== -1) {
        existingToTrash.push(f);
      }
    }

    const blob = Utilities.newBlob(bytes, mimeType, imageFileName);
    const created = charactersFolder.createFile(blob);

    for (let i = 0; i < existingToTrash.length; i++) {
      if (existingToTrash[i].getId() !== created.getId()) {
        try { existingToTrash[i].setTrashed(true); } catch (e) {}
      }
    }
  } catch (err) {
    console.warn("Could not mirror character turnaround image: " + err);
  }
}

function saveCharacterData(userFolder, characterObj, rawJsonString) {
  if (!characterObj || !characterObj.id) {
    throw new Error("Invalid character payload.");
  }

  const sub = ensureUserWorkspaceSubfolders(userFolder);
  const safeId = sanitizeId(characterObj.id, "char");
  const fileName = "lore_character_" + safeId + ".json";
  const content = typeof rawJsonString === "string" ? rawJsonString : JSON.stringify(characterObj);

  writeJsonFileAtomic(sub.characters, fileName, content);

  const legacyRoot = findNonTrashedFilesByName(userFolder, fileName);
  for (let i = 0; i < legacyRoot.length; i++) {
    try { legacyRoot[i].setTrashed(true); } catch (err) {}
  }

  saveCharacterTurnaroundMirror(sub.characters, characterObj, safeId);

  return {
    status: "success",
    characterId: characterObj.id,
    bytes: content.length
  };
}

function saveCharacter(userFolder, characterObj) {
  return jsonResponse(saveCharacterData(userFolder, characterObj));
}

function collectAllCharacterFiles(userFolder) {
  const sub = ensureUserWorkspaceSubfolders(userFolder);
  const byName = {};

  const subFiles = sub.characters.getFiles();
  while (subFiles.hasNext()) {
    const file = subFiles.next();
    if (file.isTrashed()) continue;
    const name = file.getName();
    if (name.indexOf("lore_character_") === 0 && name.slice(-5) === ".json") {
      if (!byName[name] || file.getLastUpdated().getTime() > byName[name].getLastUpdated().getTime()) {
        byName[name] = file;
      }
    }
  }

  const rootFiles = userFolder.getFiles();
  while (rootFiles.hasNext()) {
    const file = rootFiles.next();
    if (file.isTrashed()) continue;
    const name = file.getName();
    if (name.indexOf("lore_character_") === 0 && name.slice(-5) === ".json") {
      if (!byName[name]) {
        try { file.moveTo(sub.characters); } catch (moveErr) {}
        byName[name] = file;
      } else if (file.getLastUpdated().getTime() > byName[name].getLastUpdated().getTime()) {
        try {
          byName[name].setTrashed(true);
          file.moveTo(sub.characters);
          byName[name] = file;
        } catch (moveErr) {}
      } else {
        try { file.setTrashed(true); } catch (trashErr) {}
      }
    }
  }

  return Object.keys(byName).map(function (k) { return byName[k]; });
}

function listCharacters(userFolder) {
  const files = collectAllCharacterFiles(userFolder);
  const items = [];
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const name = file.getName();
    const idFromName = name.slice("lore_character_".length, -".json".length);
    items.push({
      id: idFromName,
      fileName: name,
      sizeBytes: file.getSize(),
      updatedAt: file.getLastUpdated().getTime()
    });
  }
  items.sort(function (a, b) {
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });
  return jsonResponse({ status: "success", characters: items });
}

function loadSingleCharacter(userFolder, characterId) {
  const safeId = sanitizeIdStrict(characterId);
  if (!safeId) {
    return jsonResponse({ status: "error", message: "Missing or invalid characterId." });
  }
  const sub = ensureUserWorkspaceSubfolders(userFolder);
  const fileName = "lore_character_" + safeId + ".json";

  let matches = findNonTrashedFilesByName(sub.characters, fileName);
  if (matches.length === 0) {
    matches = findNonTrashedFilesByName(userFolder, fileName);
  }
  if (matches.length === 0) {
    return jsonResponse({ status: "error", message: "Character not found in Drive." });
  }

  matches.sort(function (a, b) {
    return b.getLastUpdated().getTime() - a.getLastUpdated().getTime();
  });

  const content = matches[0].getBlob().getDataAsString();
  return jsonResponse({ status: "success", character: JSON.parse(content) });
}

function loadCharacters(userFolder) {
  const files = collectAllCharacterFiles(userFolder);
  files.sort(function (a, b) {
    return b.getLastUpdated().getTime() - a.getLastUpdated().getTime();
  });

  const characters = [];
  let totalBytes = 0;
  let truncated = false;

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const size = file.getSize();
    if (size > MAX_SINGLE_SYNC_BYTES) {
      truncated = true;
      continue;
    }
    if (totalBytes + size > MAX_SYNC_DOWN_BYTES && characters.length > 0) {
      truncated = true;
      continue;
    }
    try {
      const content = file.getBlob().getDataAsString();
      characters.push(JSON.parse(content));
      totalBytes += size;
    } catch (e) {
      console.warn("Skipped unreadable character file: " + file.getName());
    }
  }

  return jsonResponse({
    status: "success",
    characters: characters,
    truncated: truncated
  });
}

function deleteCharacter(userFolder, characterId) {
  const safeId = sanitizeIdStrict(characterId);
  if (!safeId) {
    return jsonResponse({ status: "error", message: "Missing or invalid characterId." });
  }
  const sub = ensureUserWorkspaceSubfolders(userFolder);
  const fileName = "lore_character_" + safeId + ".json";
  const tag = getCharacterTurnaroundTag(safeId);

  const targets = findNonTrashedFilesByName(sub.characters, fileName)
    .concat(findNonTrashedFilesByName(userFolder, fileName));
  for (let i = 0; i < targets.length; i++) {
    targets[i].setTrashed(true);
  }

  const allCharFiles = sub.characters.getFiles();
  while (allCharFiles.hasNext()) {
    const f = allCharFiles.next();
    if (!f.isTrashed() && f.getName().indexOf(tag) !== -1) {
      f.setTrashed(true);
    }
  }

  return jsonResponse({ status: "success" });
}

// ============================================================================
// 7. EXPORTED DELIVERABLES (PDFs, Covers, DOCX, Videos, Google Docs)
// ============================================================================

function readExportsManifest(exportsFolder) {
  const matches = findNonTrashedFilesByName(exportsFolder, EXPORTS_MANIFEST_FILE);
  if (matches.length === 0) return [];
  matches.sort(function (a, b) {
    return b.getLastUpdated().getTime() - a.getLastUpdated().getTime();
  });
  try {
    const parsed = JSON.parse(matches[0].getBlob().getDataAsString());
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    return [];
  }
}

function writeExportsManifest(exportsFolder, records) {
  writeJsonFileAtomic(exportsFolder, EXPORTS_MANIFEST_FILE, JSON.stringify(records || []));
}

function upsertExportManifestRecord(exportsFolder, record) {
  const list = readExportsManifest(exportsFolder);
  const filtered = list.filter(function (item) {
    if (!item) return false;
    if (item.id === record.id) return false;
    if (
      item.fileName === record.fileName &&
      String(item.projectTitle || "") === String(record.projectTitle || "")
    ) {
      return false;
    }
    return true;
  });
  filtered.unshift(record);
  writeExportsManifest(exportsFolder, filtered);
}

function inferExportCategory(mimeType, fileName) {
  const lowerMime = String(mimeType || "").toLowerCase();
  const lowerName = String(fileName || "").toLowerCase();
  if (lowerMime === MimeType.GOOGLE_DOCS || lowerMime === "application/vnd.google-apps.document") return "doc";
  if (lowerMime.indexOf("video/") === 0 || lowerName.slice(-5) === ".webm" || lowerName.slice(-4) === ".mp4") return "video";
  if (lowerName.indexOf("cover") !== -1 && (lowerMime.indexOf("image/") === 0 || lowerMime === "application/pdf")) return "cover";
  if (lowerMime === "application/pdf" || lowerName.slice(-4) === ".pdf") return "pdf";
  if (lowerMime.indexOf("wordprocessingml") !== -1 || lowerName.slice(-5) === ".docx") return "docx";
  if (lowerMime.indexOf("image/") === 0) return "cover";
  return "other";
}

function applyExportSharingIfEnabled(file, isGoogleDoc) {
  if (!MAKE_EXPORTS_LINK_SHARED) return;
  try {
    file.setSharing(
      DriveApp.Access.ANYONE_WITH_LINK,
      isGoogleDoc ? DriveApp.Permission.EDIT : DriveApp.Permission.VIEW
    );
  } catch (err) {
    console.warn("Could not update export sharing permissions: " + err);
  }
}

function buildExportRecordFromDriveFile(file, meta) {
  const fileId = file.getId();
  const mimeType = file.getMimeType();
  const fileName = file.getName();
  const isGoogleDoc = mimeType === MimeType.GOOGLE_DOCS || mimeType === "application/vnd.google-apps.document";
  const category = (meta && meta.category) || inferExportCategory(mimeType, fileName);

  return {
    id: fileId,
    fileName: fileName,
    category: category,
    mimeType: mimeType,
    url: file.getUrl(),
    downloadUrl: isGoogleDoc
      ? file.getUrl()
      : "https://drive.google.com/uc?export=download&id=" + encodeURIComponent(fileId),
    projectId: (meta && meta.projectId) || "",
    projectTitle: (meta && meta.projectTitle) || "",
    sizeBytes: file.getSize(),
    updatedAt: file.getLastUpdated().getTime()
  };
}

function saveExportBinaryToDrive(userFolder, opts) {
  const mimeType = sanitizeText(opts.mimeType, 120).toLowerCase();
  if (!ALLOWED_EXPORT_MIME_TYPES[mimeType]) {
    throw new Error("Unsupported export file type: " + mimeType);
  }

  let base64 = String(opts.base64Data || "");
  if (!base64) {
    throw new Error("Missing export file data.");
  }

  // Avoid duplicating multi-MB strings when already clean base64
  if (base64.indexOf("data:") === 0) {
    const commaIdx = base64.indexOf(",");
    if (commaIdx !== -1) base64 = base64.substring(commaIdx + 1);
  }
  if (/\s/.test(base64)) {
    base64 = base64.replace(/\s+/g, "");
  }

  // Reject oversized payloads before decoding to prevent OOM
  const estimatedBytes = Math.floor(base64.length * 0.75);
  if (estimatedBytes > MAX_EXPORT_BYTES) {
    throw new Error("Export file exceeds the " + Math.round(MAX_EXPORT_BYTES / (1024 * 1024)) + " MB Drive sync limit.");
  }

  const bytes = Utilities.base64Decode(base64);
  base64 = null; // Free string reference before Drive write

  if (!bytes || bytes.length === 0) {
    throw new Error("Export file was empty.");
  }
  if (bytes.length > MAX_EXPORT_BYTES) {
    throw new Error("Export file exceeds the Drive sync size limit.");
  }

  const safeFileName = sanitizeFilename(opts.fileName, "lore_export");
  const projectTitle = sanitizeText(opts.projectTitle, 140);
  const projectId = sanitizeText(opts.projectId, 100);
  const category = sanitizeText(opts.category, 24) || inferExportCategory(mimeType, safeFileName);

  const sub = ensureUserWorkspaceSubfolders(userFolder);
  const bookFolder = projectTitle
    ? getOrCreateSubfolder(sub.exports, projectTitle)
    : sub.exports;

  // Create new file FIRST, then trash old versions only after success
  const existing = findNonTrashedFilesByName(bookFolder, safeFileName);
  const blob = Utilities.newBlob(bytes, mimeType, safeFileName);
  const createdFile = bookFolder.createFile(blob);
  applyExportSharingIfEnabled(createdFile, false);

  for (let i = 0; i < existing.length; i++) {
    if (existing[i].getId() !== createdFile.getId()) {
      try { existing[i].setTrashed(true); } catch (err) {}
    }
  }

  const record = buildExportRecordFromDriveFile(createdFile, {
    category: category,
    projectId: projectId,
    projectTitle: projectTitle
  });

  upsertExportManifestRecord(sub.exports, record);
  return record;
}

function saveExportFile(userFolder, data) {
  const record = saveExportBinaryToDrive(userFolder, {
    fileName: data.fileName,
    mimeType: data.mimeType,
    base64Data: data.base64Data,
    category: data.category,
    projectId: data.projectId,
    projectTitle: data.projectTitle
  });
  return jsonResponse({ status: "success", export: record });
}

function listExports(userFolder) {
  const sub = ensureUserWorkspaceSubfolders(userFolder);
  const manifestList = readExportsManifest(sub.exports);
  const manifestById = {};
  for (let i = 0; i < manifestList.length; i++) {
    if (manifestList[i] && manifestList[i].id) {
      manifestById[manifestList[i].id] = manifestList[i];
    }
  }

  const foundById = {};

  function scanFolder(folder, inferredProjectTitle) {
    const files = folder.getFiles();
    while (files.hasNext()) {
      const file = files.next();
      if (file.isTrashed()) continue;
      const name = file.getName();
      if (name === EXPORTS_MANIFEST_FILE) continue;
      if (name.indexOf("lore_backup_") === 0 || name.indexOf("lore_character_") === 0) continue;

      const fid = file.getId();
      const meta = manifestById[fid] || { projectTitle: inferredProjectTitle || "" };
      foundById[fid] = buildExportRecordFromDriveFile(file, meta);
    }
  }

  scanFolder(sub.exports, "");
  const exportSubfolders = sub.exports.getFolders();
  while (exportSubfolders.hasNext()) {
    const bookSub = exportSubfolders.next();
    if (!bookSub.isTrashed()) scanFolder(bookSub, bookSub.getName());
  }

  const rootFiles = userFolder.getFiles();
  while (rootFiles.hasNext()) {
    const f = rootFiles.next();
    if (f.isTrashed()) continue;
    const mime = f.getMimeType();
    if (mime === MimeType.GOOGLE_DOCS || mime === "application/vnd.google-apps.document") {
      const fid = f.getId();
      if (!foundById[fid]) {
        const meta = manifestById[fid] || { category: "doc", projectTitle: f.getName() };
        foundById[fid] = buildExportRecordFromDriveFile(f, meta);
      }
    }
  }

  const exportsList = Object.keys(foundById).map(function (id) { return foundById[id]; });
  exportsList.sort(function (a, b) {
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });

  // Only rewrite manifest when contents actually changed
  if (JSON.stringify(exportsList) !== JSON.stringify(manifestList)) {
    writeExportsManifest(sub.exports, exportsList);
  }

  return jsonResponse({ status: "success", exports: exportsList });
}

/**
 * Authenticated download endpoint for private exports (alternative to public link sharing).
 */
function downloadExport(userFolder, fileId) {
  const cleanId = sanitizeText(fileId, 120);
  if (!cleanId) {
    return jsonResponse({ status: "error", message: "Missing export fileId." });
  }

  let file;
  try {
    file = DriveApp.getFileById(cleanId);
  } catch (err) {
    return jsonResponse({ status: "error", message: "Export file not found." });
  }

  if (file.isTrashed() || !isFileInsideFolder(file, userFolder.getId())) {
    return jsonResponse({ status: "error", message: "Unauthorized export file access." });
  }

  const mimeType = file.getMimeType();
  if (mimeType === MimeType.GOOGLE_DOCS || mimeType === "application/vnd.google-apps.document") {
    return jsonResponse({
      status: "success",
      fileName: file.getName(),
      mimeType: mimeType,
      url: file.getUrl()
    });
  }

  if (file.getSize() > MAX_SINGLE_SYNC_BYTES) {
    return jsonResponse({
      status: "error",
      message: "File too large for inline download; open via Drive URL instead.",
      url: file.getUrl()
    });
  }

  const blob = file.getBlob();
  return jsonResponse({
    status: "success",
    fileName: file.getName(),
    mimeType: blob.getContentType(),
    base64Data: Utilities.base64Encode(blob.getBytes())
  });
}

function deleteExport(userFolder, fileId) {
  const cleanId = sanitizeText(fileId, 120);
  if (!cleanId) {
    return jsonResponse({ status: "error", message: "Missing export fileId." });
  }

  let file;
  try {
    file = DriveApp.getFileById(cleanId);
  } catch (err) {
    return jsonResponse({ status: "error", message: "Export file not found." });
  }

  if (!isFileInsideFolder(file, userFolder.getId())) {
    return jsonResponse({ status: "error", message: "Unauthorized export file access." });
  }

  file.setTrashed(true);

  const sub = ensureUserWorkspaceSubfolders(userFolder);
  const manifest = readExportsManifest(sub.exports).filter(function (item) {
    return item && item.id !== cleanId;
  });
  writeExportsManifest(sub.exports, manifest);

  return jsonResponse({ status: "success" });
}

// ============================================================================
// 8. CHUNKED LARGE-FILE UPLOADS
// ============================================================================

function cleanupStaleChunkFolders(userFolder) {
  const cutoffMs = Date.now() - 6 * 60 * 60 * 1000;
  try {
    const folders = userFolder.getFolders();
    while (folders.hasNext()) {
      const f = folders.next();
      if (f.isTrashed()) continue;
      if (
        f.getName().indexOf(CHUNK_TEMP_PREFIX) === 0 &&
        f.getLastUpdated().getTime() < cutoffMs
      ) {
        f.setTrashed(true);
      }
    }
  } catch (err) {}
}

function findChunkTempFolder(userFolder, uploadId) {
  const safeUploadId = sanitizeIdStrict(uploadId);
  if (!safeUploadId) return null;
  const folderName = CHUNK_TEMP_PREFIX + safeUploadId;
  const iter = userFolder.getFoldersByName(folderName);
  while (iter.hasNext()) {
    const f = iter.next();
    if (!f.isTrashed()) return f;
  }
  return null;
}

function handleUploadInit(userFolder, data) {
  cleanupStaleChunkFolders(userFolder);

  const target = sanitizeText(data.target, 24);
  if (target !== "project" && target !== "character" && target !== "export") {
    return jsonResponse({ status: "error", message: "Invalid upload target." });
  }

  const totalChunks = Number(data.totalChunks);
  if (!Number.isInteger(totalChunks) || totalChunks < 1 || totalChunks > MAX_CHUNK_COUNT) {
    return jsonResponse({ status: "error", message: "Invalid chunk count." });
  }

  if (target === "export") {
    const mimeType = sanitizeText(data.mimeType, 120).toLowerCase();
    if (!ALLOWED_EXPORT_MIME_TYPES[mimeType]) {
      return jsonResponse({ status: "error", message: "Unsupported export MIME type." });
    }
  }

  const uploadId = Utilities.getUuid().replace(/-/g, "").substring(0, 20);
  const tmpFolder = userFolder.createFolder(CHUNK_TEMP_PREFIX + uploadId);
  const meta = {
    uploadId: uploadId,
    target: target,
    totalChunks: totalChunks,
    fileName: sanitizeFilename(data.fileName, "lore_upload"),
    mimeType: sanitizeText(data.mimeType, 120).toLowerCase(),
    category: sanitizeText(data.category, 24),
    projectId: sanitizeText(data.projectId, 100),
    projectTitle: sanitizeText(data.projectTitle, 140),
    createdAt: Date.now()
  };
  tmpFolder.createFile("_meta.json", JSON.stringify(meta), MimeType.PLAIN_TEXT);

  return jsonResponse({ status: "success", uploadId: uploadId });
}

function handleUploadChunk(userFolder, data) {
  const uploadId = sanitizeIdStrict(data.uploadId);
  const rawIdx = data.chunkIndex;
  const chunkIndex = (rawIdx === null || rawIdx === undefined || rawIdx === "")
    ? NaN
    : Number(rawIdx);
  const chunkData = typeof data.chunkData === "string" ? data.chunkData : "";

  if (!uploadId || !Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= MAX_CHUNK_COUNT) {
    return jsonResponse({ status: "error", message: "Invalid chunk parameters." });
  }

  const tmpFolder = findChunkTempFolder(userFolder, uploadId);
  if (!tmpFolder) {
    return jsonResponse({ status: "error", message: "Upload session expired or not found." });
  }

  const paddedIndex = ("0000" + chunkIndex).slice(-4);
  const partName = "part_" + paddedIndex + ".txt";
  const existing = findNonTrashedFilesByName(tmpFolder, partName);
  const blob = Utilities.newBlob(chunkData, MimeType.PLAIN_TEXT, partName);
  const created = tmpFolder.createFile(blob);

  for (let i = 0; i < existing.length; i++) {
    if (existing[i].getId() !== created.getId()) {
      try { existing[i].setTrashed(true); } catch (err) {}
    }
  }

  return jsonResponse({ status: "success", chunkIndex: chunkIndex });
}

function handleUploadComplete(userFolder, data) {
  const uploadId = sanitizeIdStrict(data.uploadId);
  const tmpFolder = findChunkTempFolder(userFolder, uploadId);
  if (!tmpFolder) {
    return jsonResponse({ status: "error", message: "Upload session not found." });
  }

  try {
    const metaFiles = findNonTrashedFilesByName(tmpFolder, "_meta.json");
    if (metaFiles.length === 0) {
      throw new Error("Upload metadata missing.");
    }
    const meta = JSON.parse(metaFiles[0].getBlob().getDataAsString());

    // Single pass over folder instead of N separate getFilesByName queries
    const partMap = {};
    const tmpFiles = tmpFolder.getFiles();
    while (tmpFiles.hasNext()) {
      const f = tmpFiles.next();
      if (!f.isTrashed()) {
        partMap[f.getName()] = f;
      }
    }

    const parts = [];
    for (let i = 0; i < meta.totalChunks; i++) {
      const partName = "part_" + ("0000" + i).slice(-4) + ".txt";
      if (!partMap[partName]) {
        throw new Error("Missing upload chunk " + i + " of " + meta.totalChunks);
      }
      parts.push(partMap[partName].getBlob().getDataAsString());
    }

    const assembled = parts.join("");
    parts.length = 0; // Release chunk array immediately to reduce peak heap

    if (meta.target === "project") {
      const projectObj = JSON.parse(assembled);
      const result = saveProjectData(userFolder, projectObj, assembled);
      return jsonResponse(result);
    }

    if (meta.target === "character") {
      const characterObj = JSON.parse(assembled);
      const result = saveCharacterData(userFolder, characterObj, assembled);
      return jsonResponse(result);
    }

    if (meta.target === "export") {
      const record = saveExportBinaryToDrive(userFolder, {
        fileName: meta.fileName,
        mimeType: meta.mimeType,
        base64Data: assembled,
        category: meta.category,
        projectId: meta.projectId,
        projectTitle: meta.projectTitle
      });
      return jsonResponse({ status: "success", export: record });
    }

    return jsonResponse({ status: "error", message: "Unknown upload target." });
  } finally {
    try { tmpFolder.setTrashed(true); } catch (cleanupErr) {}
  }
}

function handleUploadAbort(userFolder, data) {
  const uploadId = sanitizeIdStrict(data.uploadId);
  const tmpFolder = findChunkTempFolder(userFolder, uploadId);
  if (tmpFolder) {
    tmpFolder.setTrashed(true);
  }
  return jsonResponse({ status: "success" });
}

// ============================================================================
// 9. USER SETTINGS & AI MODEL PREFERENCES SYNC
// ============================================================================

function saveUserSettings(userFolder, settingsObj) {
  if (!settingsObj || typeof settingsObj !== "object") {
    return jsonResponse({ status: "error", message: "Invalid settings payload." });
  }
  const sub = ensureUserWorkspaceSubfolders(userFolder);
  const content = JSON.stringify({
    modelPreferences: settingsObj.modelPreferences || null,
    defaultAuthorName: sanitizeText(settingsObj.defaultAuthorName, 120),
    updatedAt: Number(settingsObj.updatedAt) || Date.now()
  });

  writeJsonFileAtomic(sub.settings, USER_SETTINGS_FILE, content);
  return jsonResponse({ status: "success" });
}

function loadUserSettings(userFolder) {
  const sub = ensureUserWorkspaceSubfolders(userFolder);
  const existing = findNonTrashedFilesByName(sub.settings, USER_SETTINGS_FILE);
  if (existing.length === 0) {
    return jsonResponse({ status: "success", settings: null });
  }
  existing.sort(function (a, b) {
    return b.getLastUpdated().getTime() - a.getLastUpdated().getTime();
  });
  try {
    const parsed = JSON.parse(existing[0].getBlob().getDataAsString());
    return jsonResponse({ status: "success", settings: parsed });
  } catch (err) {
    return jsonResponse({ status: "success", settings: null });
  }
}

// ============================================================================
// 10. GOOGLE DOCS MANUSCRIPT & CHILDREN'S BOOK EXPORT
// ============================================================================

function exportToDoc(userFolder, data) {
  const title = sanitizeText(data.title, 200) || "Untitled Manuscript";
  const authorName = sanitizeText(data.authorName, 120);
  const description = String(data.description || "").trim();
  const chapters = Array.isArray(data.chapters) ? data.chapters : [];
  const projectId = sanitizeText(data.projectId, 100);

  const sub = ensureUserWorkspaceSubfolders(userFolder);
  const bookExportsFolder = getOrCreateSubfolder(sub.exports, title);

  const newDoc = DocumentApp.create(title);
  const file = DriveApp.getFileById(newDoc.getId());
  // Move out of root Drive immediately so errors never leave orphaned Docs behind
  file.moveTo(bookExportsFolder);

  const body = newDoc.getBody();
  // Reuse the initial empty paragraph instead of leaving a blank top line
  const firstPara = body.getNumChildren() > 0 && body.getChild(0).getType() === DocumentApp.ElementType.PARAGRAPH
    ? body.getChild(0).asParagraph()
    : body.appendParagraph("");
  firstPara.setText(title).setHeading(DocumentApp.ParagraphHeading.TITLE);

  if (authorName) {
    body.appendParagraph("By " + authorName)
      .setHeading(DocumentApp.ParagraphHeading.SUBTITLE);
  }

  if (description) {
    body.appendParagraph(description)
      .setHeading(DocumentApp.ParagraphHeading.NORMAL);
  }

  if (chapters.length > 0) {
    body.appendPageBreak();
  }

  chapters.forEach(function (chap, idx) {
    const chapNum = chap && chap.chapterNumber ? chap.chapterNumber : "";
    const chapTitle = chap && chap.title ? String(chap.title) : "";
    const headingText = chapNum ? ("Chapter " + chapNum + ": " + chapTitle) : chapTitle;

    if (headingText) {
      body.appendParagraph(headingText)
        .setHeading(DocumentApp.ParagraphHeading.HEADING1);
    }

    // Optional support for illustrated picture-book pages
    if (chap && typeof chap.imageDataUrl === "string") {
      const imgMatch = chap.imageDataUrl.match(/^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=\s]+)$/i);
      if (imgMatch) {
        try {
          const imgBytes = Utilities.base64Decode(imgMatch[2].replace(/\s+/g, ""));
          const imgBlob = Utilities.newBlob(imgBytes, imgMatch[1], "page_" + (idx + 1));
          const inlineImg = body.appendImage(imgBlob);
          if (inlineImg.getWidth() > 450) {
            const ratio = 450 / inlineImg.getWidth();
            inlineImg.setWidth(450).setHeight(Math.round(inlineImg.getHeight() * ratio));
          }
        } catch (imgErr) {
          console.warn("Skipped unreadable chapter image: " + imgErr);
        }
      }
    }

    const paragraphs = String((chap && chap.content) || "").split(/\r?\n/);
    paragraphs.forEach(function (p) {
      const trimmed = p.trim();
      if (!trimmed) return;
      const cleanText = trimmed
        .replace(/^#+\s*/, "")
        .replace(/\*\*([^\s*][^*]*?)\*\*/g, "$1")
        .replace(/\*([^\s*][^*]*?)\*/g, "$1");
      body.appendParagraph(cleanText)
        .setHeading(DocumentApp.ParagraphHeading.NORMAL);
    });

    if (idx < chapters.length - 1) {
      body.appendPageBreak();
    }
  });

  newDoc.saveAndClose();
  applyExportSharingIfEnabled(file, true);

  const record = buildExportRecordFromDriveFile(file, {
    category: "doc",
    projectId: projectId,
    projectTitle: title
  });
  upsertExportManifestRecord(sub.exports, record);

  return jsonResponse({
    status: "success",
    url: newDoc.getUrl(),
    export: record
  });
}
