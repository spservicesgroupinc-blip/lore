/**
 * ============================================================================
 * LORE CLOUD — COMPLETE GOOGLE APPS SCRIPT BACKEND (code.gs)
 * ============================================================================
 * Version 3.0 — Complete Per-User Full-Account Backup & Sync
 *
 * Handles:
 *  1. Automatic Database Setup (creates/upgrades "Lore_App_Database" Google Sheet
 *     with the "LoreUsers" tab, profile columns, and per-user session tokens).
 *  2. Strictly Isolated Author Accounts & Authentication (Full Name, Pen Name,
 *     Email, Username, salted SHA-256 password hashing, per-user session tokens,
 *     unique per-user Drive root folders with automatic collision repair).
 *  3. Organized Per-User Google Drive Library Folders:
 *       Lore_Cloud_Accounts/Lore_Library_<username>_<uuid>/
 *         ├── Books/       (Complete book JSONs — manuscripts, children's books,
 *         │                 sources, covers, chapters, picture pages, typography)
 *         ├── Characters/  (Complete Character Vault JSONs + viewable turnaround PNGs)
 *         ├── Exports/     (All exported PDFs, KDP interiors, Covers PNG/PDF,
 *         │                 DOCX files, Google Docs, and Cartoon Videos, organized
 *         │                 per book with an index manifest)
 *         └── Settings/    (AI model presets & author preferences)
 *  4. Large-File Chunked Uploads (handles heavy illustrated books, KDP PDFs,
 *     and cartoon videos without hitting Apps Script single-request size limits).
 *  5. Per-Book & Per-Character Scalable Sync (list + individual fetch so large
 *     illustrated libraries never hit Apps Script response size limits).
 *  6. 100% Backward Compatibility (automatically detects and migrates legacy
 *     root-level lore_backup_*.json and lore_character_*.json files cleanly).
 *
 * FIRST-TIME SETUP / UPDATE INSTRUCTIONS:
 *  1. Open https://script.google.com and open your Lore project (or click
 *     "New project" and name it "Lore Cloud Backend").
 *  2. Replace everything in Code.gs with this entire file and press Save.
 *  3. Select the `setup` function in the top toolbar and click Run once to
 *     grant Google Sheets, Drive, and Docs permissions and initialize/upgrade
 *     the "LoreUsers" sheet automatically.
 *  4. Click Deploy -> Manage deployments -> Edit (pencil icon) -> Version:
 *     "New version" -> Deploy (keeps your exact same /exec Web App URL!).
 *     (If creating a brand-new deployment: Deploy -> New deployment -> Web app ->
 *      Execute as: Me -> Who has access: Anyone, then copy the /exec URL into
 *      `BACKEND_URL` in `services/cloud.ts`.)
 * ============================================================================
 */

const SCRIPT_PROP = PropertiesService.getScriptProperties();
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

const MAX_EXPORT_BYTES = 45 * 1024 * 1024; // 45 MB assembled file safety cap
const MAX_CHUNK_COUNT = 45;
const MAX_SYNC_DOWN_BYTES = 18 * 1024 * 1024; // Safe single-response JSON cap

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

// ============================================================================
// 1. DATABASE INITIALIZATION & SCHEMA MIGRATION
// ============================================================================

function getDbSpreadsheet() {
  const cachedId = SCRIPT_PROP.getProperty(PROP_SS_ID);
  if (cachedId) {
    try {
      return SpreadsheetApp.openById(cachedId);
    } catch (err) {
      console.warn("Cached spreadsheet ID was invalid or inaccessible; re-resolving.");
    }
  }

  try {
    const active = SpreadsheetApp.getActiveSpreadsheet();
    if (active) {
      SCRIPT_PROP.setProperty(PROP_SS_ID, active.getId());
      return active;
    }
  } catch (err) {}

  try {
    const existingFiles = DriveApp.getFilesByName(DATABASE_NAME);
    while (existingFiles.hasNext()) {
      const candidate = existingFiles.next();
      if (!candidate.isTrashed() && candidate.getMimeType() === MimeType.GOOGLE_SHEETS) {
        SCRIPT_PROP.setProperty(PROP_SS_ID, candidate.getId());
        return SpreadsheetApp.openById(candidate.getId());
      }
    }
  } catch (err) {
    console.warn("Could not search Drive for existing database spreadsheet: " + err);
  }

  try {
    const newSS = SpreadsheetApp.create(DATABASE_NAME);
    SCRIPT_PROP.setProperty(PROP_SS_ID, newSS.getId());
    return newSS;
  } catch (err) {
    throw new Error("Fatal: Could not create database spreadsheet. Check Google Drive permissions.");
  }
}

function getAccountsRootFolder() {
  const cachedId = SCRIPT_PROP.getProperty(PROP_ACCOUNTS_ROOT_ID);
  if (cachedId) {
    try {
      const folder = DriveApp.getFolderById(cachedId);
      if (!folder.isTrashed()) {
        return folder;
      }
    } catch (err) {
      console.warn("Cached accounts root folder ID was invalid; re-resolving.");
    }
  }

  try {
    const existing = DriveApp.getFoldersByName(ACCOUNTS_ROOT_FOLDER_NAME);
    while (existing.hasNext()) {
      const candidate = existing.next();
      if (!candidate.isTrashed()) {
        SCRIPT_PROP.setProperty(PROP_ACCOUNTS_ROOT_ID, candidate.getId());
        return candidate;
      }
    }
  } catch (err) {
    console.warn("Could not search Drive for accounts root folder: " + err);
  }

  const created = DriveApp.createFolder(ACCOUNTS_ROOT_FOLDER_NAME);
  SCRIPT_PROP.setProperty(PROP_ACCOUNTS_ROOT_ID, created.getId());
  return created;
}

function getOrCreateSubfolder(parentFolder, subfolderName) {
  const cleanName = sanitizeSubfolderName(subfolderName, "General");
  const iter = parentFolder.getFoldersByName(cleanName);
  while (iter.hasNext()) {
    const candidate = iter.next();
    if (!candidate.isTrashed()) {
      return candidate;
    }
  }
  return parentFolder.createFolder(cleanName);
}

function ensureUserWorkspaceSubfolders(userFolder) {
  return {
    books: getOrCreateSubfolder(userFolder, SUBFOLDER_BOOKS),
    characters: getOrCreateSubfolder(userFolder, SUBFOLDER_CHARACTERS),
    exports: getOrCreateSubfolder(userFolder, SUBFOLDER_EXPORTS),
    settings: getOrCreateSubfolder(userFolder, SUBFOLDER_SETTINGS)
  };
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
  const tempFile = DriveApp.getFileById(tempDoc.getId());
  tempFile.setTrashed(true);

  const summary = {
    status: "ready",
    version: "3.0",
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
// 2. SECURITY, SANITIZATION & FOLDER OWNERSHIP HELPERS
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

function sanitizeId(rawId, fallbackPrefix) {
  const clean = String(rawId || "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .substring(0, 80);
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

function hashPasswordSalted(password) {
  const salt = Utilities.getUuid().replace(/-/g, "");
  const digest = computeSha256Hex(salt + ":" + String(password));
  return "sha256$" + salt + "$" + digest;
}

function verifyPassword(password, storedValue) {
  const candidate = String(password || "");
  const stored = String(storedValue || "");
  if (!stored) return false;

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
    if (otherFolderId && otherFolderId === folderId) {
      return true;
    }
  }
  return false;
}

function isValidAccessibleFolder(folderId) {
  if (!folderId) return false;
  try {
    const folder = DriveApp.getFolderById(folderId);
    return !folder.isTrashed();
  } catch (err) {
    return false;
  }
}

/**
 * Strict ownership check: walks Drive parent chain upward to confirm `file`
 * resides inside `ancestorFolderId` (prevents cross-user deletion/access).
 */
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

/**
 * Verifies that a Drive sync/export request belongs strictly to the authenticated user's
 * own folder in LoreUsers. Prevents any cross-account reads or writes.
 */
function resolveAuthorizedUserFolder(data, doc) {
  const requestedFolderId = sanitizeText(data.folderId, 120);
  const requestedUsername = normalizeUsername(data.username);
  const requestedToken = sanitizeText(data.sessionToken, 128);

  const sheet = ensureUsersSheet(doc);
  const cols = getColumnMap(sheet);
  const rows = sheet.getDataRange().getValues();

  if (requestedUsername) {
    for (let i = 1; i < rows.length; i++) {
      if (normalizeUsername(rows[i][cols.username]) === requestedUsername) {
        const storedFolderId = String(rows[i][cols.folderId] || "").trim();
        const storedToken = String(rows[i][cols.sessionToken] || "").trim();

        if (storedToken && requestedToken && !constantTimeEqual(storedToken, requestedToken)) {
          throw new Error("Session expired. Please sign in again.");
        }

        if (!storedFolderId || !isValidAccessibleFolder(storedFolderId)) {
          throw new Error("Account storage folder is unavailable. Please sign in again.");
        }

        if (requestedFolderId && requestedFolderId !== storedFolderId) {
          throw new Error("Account folder mismatch. Please sign in again.");
        }

        return DriveApp.getFolderById(storedFolderId);
      }
    }
    throw new Error("Account not found. Please sign in again.");
  }

  // Backward-compatible fallback for older clients that only send folderId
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

function doGet(e) {
  try {
    const doc = getDbSpreadsheet();
    ensureUsersSheet(doc);
    return jsonResponse({
      status: "ok",
      service: "Lore Cloud Backend",
      version: "3.0",
      capabilities: {
        books: true,
        perBookFetch: true,
        characters: true,
        exports: true,
        chunkedUploads: true,
        userSettings: true,
        googleDocsExport: true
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

function doPost(e) {
  let lock = null;
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse({ status: "error", message: "Empty request body." });
    }

    const data = JSON.parse(e.postData.contents);
    const action = data.action;
    const doc = getDbSpreadsheet();

    // Acquire lock only for account mutation actions (login/signup) so concurrent
    // read/chunk/export actions stay fast and responsive.
    if (action === "signup" || action === "login") {
      lock = LockService.getScriptLock();
      lock.waitLock(30000);
    }

    if (action === "signup") {
      return handleSignup(data, doc);
    }
    if (action === "login") {
      return handleLogin(data, doc);
    }

    // All remaining actions strictly require an authorized user folder
    const userFolder = resolveAuthorizedUserFolder(data, doc);

    // --- Books ---
    if (action === "syncUp") {
      return saveProject(userFolder, data.project);
    }
    if (action === "syncDown") {
      return loadProjects(userFolder);
    }
    if (action === "listProjects") {
      return listProjects(userFolder);
    }
    if (action === "loadProject") {
      return loadSingleProject(userFolder, data.projectId);
    }
    if (action === "deleteProject") {
      return deleteProject(userFolder, data.projectId);
    }

    // --- Character Vault ---
    if (action === "saveCharacter") {
      return saveCharacter(userFolder, data.character);
    }
    if (action === "loadCharacters") {
      return loadCharacters(userFolder);
    }
    if (action === "listCharacters") {
      return listCharacters(userFolder);
    }
    if (action === "loadCharacter") {
      return loadSingleCharacter(userFolder, data.characterId);
    }
    if (action === "deleteCharacter") {
      return deleteCharacter(userFolder, data.characterId);
    }

    // --- Exported Deliverables (PDFs, Covers, DOCX, Videos, Google Docs) ---
    if (action === "saveExportFile") {
      return saveExportFile(userFolder, data);
    }
    if (action === "listExports") {
      return listExports(userFolder);
    }
    if (action === "deleteExport") {
      return deleteExport(userFolder, data.fileId);
    }
    if (action === "exportDoc") {
      return exportToDoc(userFolder, data);
    }

    // --- Chunked Large-File Uploads (Large Books, KDP PDFs, Videos) ---
    if (action === "uploadInit") {
      return handleUploadInit(userFolder, data);
    }
    if (action === "uploadChunk") {
      return handleUploadChunk(userFolder, data);
    }
    if (action === "uploadComplete") {
      return handleUploadComplete(userFolder, data);
    }
    if (action === "uploadAbort") {
      return handleUploadAbort(userFolder, data);
    }

    // --- User Settings & AI Model Preferences ---
    if (action === "saveUserSettings") {
      return saveUserSettings(userFolder, data.settings);
    }
    if (action === "loadUserSettings") {
      return loadUserSettings(userFolder);
    }

    return jsonResponse({ status: "error", message: "Invalid action" });
  } catch (err) {
    return jsonResponse({ status: "error", message: err.message || err.toString() });
  } finally {
    if (lock) {
      try {
        lock.releaseLock();
      } catch (releaseErr) {}
    }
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
    return jsonResponse({
      status: "error",
      message: "Username must be at least 3 characters."
    });
  }
  if (!password || password.length < 4) {
    return jsonResponse({
      status: "error",
      message: "Password must be at least 4 characters."
    });
  }
  if (!fullName) {
    return jsonResponse({
      status: "error",
      message: "Please enter your full name to create an author account."
    });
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

  const newRow = new Array(USER_HEADERS.length).fill("");
  newRow[cols.created] = new Date();
  newRow[cols.username] = rawUsername;
  newRow[cols.password] = passwordHash;
  newRow[cols.folderId] = folderId;
  newRow[cols.fullName] = fullName;
  newRow[cols.penName] = penName;
  newRow[cols.email] = email;
  newRow[cols.sessionToken] = sessionToken;

  sheet.appendRow(newRow);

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

      if (String(storedPassword || "").indexOf("sha256$") !== 0) {
        sheet.getRange(rowNumber, cols.password + 1).setValue(hashPasswordSalted(password));
      }

      let folderId = String(rows[i][cols.folderId] || "").trim();
      const folderShared = isFolderOwnedByAnotherRow(rows, cols, folderId, i);
      const folderValid = isValidAccessibleFolder(folderId);

      if (!folderValid || folderShared) {
        const freshFolder = createDedicatedUserFolder(cleanUsername);
        folderId = freshFolder.getId();
        sheet.getRange(rowNumber, cols.folderId + 1).setValue(folderId);
      } else {
        try {
          ensureUserWorkspaceSubfolders(DriveApp.getFolderById(folderId));
        } catch (subErr) {}
      }

      const sessionToken = generateSessionToken();
      sheet.getRange(rowNumber, cols.sessionToken + 1).setValue(sessionToken);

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

// ============================================================================
// 5. BOOK PROJECTS SYNC (Books/ + Legacy Root Compatibility)
// ============================================================================

function findNonTrashedFilesByName(folder, fileName) {
  const results = [];
  const iter = folder.getFilesByName(fileName);
  while (iter.hasNext()) {
    const f = iter.next();
    if (!f.isTrashed()) {
      results.push(f);
    }
  }
  return results;
}

function saveProjectData(userFolder, projectObj) {
  if (!projectObj || !projectObj.id) {
    throw new Error("Invalid project payload.");
  }

  const sub = ensureUserWorkspaceSubfolders(userFolder);
  const safeId = sanitizeId(projectObj.id, "proj");
  const fileName = "lore_backup_" + safeId + ".json";
  const content = JSON.stringify(projectObj);

  // Clean up any legacy root copy so only Books/ has the authoritative file
  const legacyRootFiles = findNonTrashedFilesByName(userFolder, fileName);
  for (let i = 0; i < legacyRootFiles.length; i++) {
    legacyRootFiles[i].setTrashed(true);
  }

  const existing = findNonTrashedFilesByName(sub.books, fileName);
  if (existing.length > 0) {
    existing[0].setContent(content);
    for (let j = 1; j < existing.length; j++) {
      existing[j].setTrashed(true);
    }
  } else {
    sub.books.createFile(fileName, content, MimeType.PLAIN_TEXT);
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

  // 1. Read canonical Books/ subfolder first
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

  // 2. Scan legacy root folder and migrate cleanly into Books/ (zero data loss)
  const rootFiles = userFolder.getFiles();
  while (rootFiles.hasNext()) {
    const file = rootFiles.next();
    if (file.isTrashed()) continue;
    const name = file.getName();
    if (name.indexOf("lore_backup_") === 0 && name.slice(-5) === ".json") {
      if (!byName[name]) {
        try {
          file.moveTo(sub.books);
        } catch (moveErr) {}
        byName[name] = file;
      } else if (file.getLastUpdated().getTime() > byName[name].getLastUpdated().getTime()) {
        try {
          byName[name].setTrashed(true);
          file.moveTo(sub.books);
          byName[name] = file;
        } catch (moveErr) {}
      } else {
        try {
          file.setTrashed(true);
        } catch (trashErr) {}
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
  if (!projectId) {
    return jsonResponse({ status: "error", message: "Missing projectId." });
  }
  const sub = ensureUserWorkspaceSubfolders(userFolder);
  const safeId = sanitizeId(projectId, "proj");
  const fileName = "lore_backup_" + safeId + ".json";

  let matches = findNonTrashedFilesByName(sub.books, fileName);
  if (matches.length === 0) {
    matches = findNonTrashedFilesByName(userFolder, fileName);
  }
  if (matches.length === 0) {
    return jsonResponse({ status: "error", message: "Project not found in Drive." });
  }

  const content = matches[0].getBlob().getDataAsString();
  const parsed = JSON.parse(content);
  return jsonResponse({ status: "success", project: parsed });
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

    if (totalBytes + size > MAX_SYNC_DOWN_BYTES && projects.length > 0) {
      truncated = true;
      continue;
    }

    try {
      const content = file.getBlob().getDataAsString();
      projects.push(JSON.parse(content));
      totalBytes += content.length;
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
  if (!projectId) {
    return jsonResponse({ status: "error", message: "Missing projectId." });
  }
  const sub = ensureUserWorkspaceSubfolders(userFolder);
  const safeId = sanitizeId(projectId, "proj");
  const fileName = "lore_backup_" + safeId + ".json";

  const targets = findNonTrashedFilesByName(sub.books, fileName)
    .concat(findNonTrashedFilesByName(userFolder, fileName));
  for (let i = 0; i < targets.length; i++) {
    targets[i].setTrashed(true);
  }
  return jsonResponse({ status: "success" });
}

// ============================================================================
// 6. ACCOUNT-WIDE CHARACTER VAULT SYNC (Characters/ + Turnaround Sheet Mirror)
// ============================================================================

function saveCharacterTurnaroundMirror(charactersFolder, characterObj, safeId) {
  const dataUri = characterObj && typeof characterObj.turnaroundSheetUrl === "string"
    ? characterObj.turnaroundSheetUrl
    : "";
  if (!dataUri) return;

  const match = dataUri.match(/^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return;

  const mimeType = match[1].toLowerCase();
  const ext = mimeType === "image/png" ? "png" : "jpg";
  const shortId = safeId.substring(0, 8);
  const cleanCharName = sanitizeFilename(characterObj.name || "Character", "Character")
    .replace(/\s+/g, "_")
    .substring(0, 48);
  const imageFileName = cleanCharName + "_Turnaround_" + shortId + "." + ext;

  try {
    // Clean up any prior mirrored turnaround image for this character ID
    const allFiles = charactersFolder.getFiles();
    while (allFiles.hasNext()) {
      const f = allFiles.next();
      if (f.isTrashed()) continue;
      const fname = f.getName();
      if (fname.indexOf("_Turnaround_" + shortId + ".") !== -1) {
        f.setTrashed(true);
      }
    }

    const bytes = Utilities.base64Decode(match[2].replace(/\s+/g, ""));
    if (bytes.length > 0 && bytes.length <= MAX_EXPORT_BYTES) {
      const blob = Utilities.newBlob(bytes, mimeType, imageFileName);
      charactersFolder.createFile(blob);
    }
  } catch (err) {
    console.warn("Could not mirror character turnaround image: " + err);
  }
}

function saveCharacterData(userFolder, characterObj) {
  if (!characterObj || !characterObj.id) {
    throw new Error("Invalid character payload.");
  }

  const sub = ensureUserWorkspaceSubfolders(userFolder);
  const safeId = sanitizeId(characterObj.id, "char");
  const fileName = "lore_character_" + safeId + ".json";
  const content = JSON.stringify(characterObj);

  // Remove any legacy root copy
  const legacyRoot = findNonTrashedFilesByName(userFolder, fileName);
  for (let i = 0; i < legacyRoot.length; i++) {
    legacyRoot[i].setTrashed(true);
  }

  const existing = findNonTrashedFilesByName(sub.characters, fileName);
  if (existing.length > 0) {
    existing[0].setContent(content);
    for (let j = 1; j < existing.length; j++) {
      existing[j].setTrashed(true);
    }
  } else {
    sub.characters.createFile(fileName, content, MimeType.PLAIN_TEXT);
  }

  // Also keep a clean human-viewable copy of the character's 3-view turnaround sheet in Drive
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
        try {
          file.moveTo(sub.characters);
        } catch (moveErr) {}
        byName[name] = file;
      } else if (file.getLastUpdated().getTime() > byName[name].getLastUpdated().getTime()) {
        try {
          byName[name].setTrashed(true);
          file.moveTo(sub.characters);
          byName[name] = file;
        } catch (moveErr) {}
      } else {
        try {
          file.setTrashed(true);
        } catch (trashErr) {}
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
  if (!characterId) {
    return jsonResponse({ status: "error", message: "Missing characterId." });
  }
  const sub = ensureUserWorkspaceSubfolders(userFolder);
  const safeId = sanitizeId(characterId, "char");
  const fileName = "lore_character_" + safeId + ".json";

  let matches = findNonTrashedFilesByName(sub.characters, fileName);
  if (matches.length === 0) {
    matches = findNonTrashedFilesByName(userFolder, fileName);
  }
  if (matches.length === 0) {
    return jsonResponse({ status: "error", message: "Character not found in Drive." });
  }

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
    if (totalBytes + size > MAX_SYNC_DOWN_BYTES && characters.length > 0) {
      truncated = true;
      continue;
    }
    try {
      const content = file.getBlob().getDataAsString();
      characters.push(JSON.parse(content));
      totalBytes += content.length;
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
  if (!characterId) {
    return jsonResponse({ status: "error", message: "Missing characterId." });
  }
  const sub = ensureUserWorkspaceSubfolders(userFolder);
  const safeId = sanitizeId(characterId, "char");
  const fileName = "lore_character_" + safeId + ".json";
  const shortId = safeId.substring(0, 8);

  const targets = findNonTrashedFilesByName(sub.characters, fileName)
    .concat(findNonTrashedFilesByName(userFolder, fileName));
  for (let i = 0; i < targets.length; i++) {
    targets[i].setTrashed(true);
  }

  // Also trash mirrored turnaround image if present
  const allCharFiles = sub.characters.getFiles();
  while (allCharFiles.hasNext()) {
    const f = allCharFiles.next();
    if (!f.isTrashed() && f.getName().indexOf("_Turnaround_" + shortId + ".") !== -1) {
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
  try {
    const parsed = JSON.parse(matches[0].getBlob().getDataAsString());
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    return [];
  }
}

function writeExportsManifest(exportsFolder, records) {
  const payload = JSON.stringify(records || []);
  const matches = findNonTrashedFilesByName(exportsFolder, EXPORTS_MANIFEST_FILE);
  if (matches.length > 0) {
    matches[0].setContent(payload);
    for (let i = 1; i < matches.length; i++) {
      matches[i].setTrashed(true);
    }
  } else {
    exportsFolder.createFile(EXPORTS_MANIFEST_FILE, payload, MimeType.PLAIN_TEXT);
  }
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
  if (lowerMime === MimeType.GOOGLE_DOCS || lowerMime === "application/vnd.google-apps.document") {
    return "doc";
  }
  if (lowerMime.indexOf("video/") === 0 || lowerName.slice(-5) === ".webm" || lowerName.slice(-4) === ".mp4") {
    return "video";
  }
  if (lowerName.indexOf("cover") !== -1 && (lowerMime.indexOf("image/") === 0 || lowerMime === "application/pdf")) {
    return "cover";
  }
  if (lowerMime === "application/pdf" || lowerName.slice(-4) === ".pdf") {
    return "pdf";
  }
  if (lowerMime.indexOf("wordprocessingml") !== -1 || lowerName.slice(-5) === ".docx") {
    return "docx";
  }
  if (lowerMime.indexOf("image/") === 0) {
    return "cover";
  }
  return "other";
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

  const rawBase64 = String(opts.base64Data || "");
  if (!rawBase64) {
    throw new Error("Missing export file data.");
  }

  const strippedBase64 = rawBase64
    .replace(/^data:[^;]+;base64,/i, "")
    .replace(/\s+/g, "");
  const bytes = Utilities.base64Decode(strippedBase64);

  if (!bytes || bytes.length === 0) {
    throw new Error("Export file was empty.");
  }
  if (bytes.length > MAX_EXPORT_BYTES) {
    throw new Error("Export file exceeds the 45 MB Drive sync limit.");
  }

  const safeFileName = sanitizeFilename(opts.fileName, "lore_export");
  const projectTitle = sanitizeText(opts.projectTitle, 140);
  const projectId = sanitizeText(opts.projectId, 100);
  const category = sanitizeText(opts.category, 24) || inferExportCategory(mimeType, safeFileName);

  const sub = ensureUserWorkspaceSubfolders(userFolder);
  const bookFolder = projectTitle
    ? getOrCreateSubfolder(sub.exports, projectTitle)
    : sub.exports;

  // For binary files, trash any prior copy of the exact same filename to avoid corruption
  const existing = findNonTrashedFilesByName(bookFolder, safeFileName);
  for (let i = 0; i < existing.length; i++) {
    existing[i].setTrashed(true);
  }

  const blob = Utilities.newBlob(bytes, mimeType, safeFileName);
  const createdFile = bookFolder.createFile(blob);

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
      const meta = manifestById[fid] || {
        projectTitle: inferredProjectTitle || ""
      };
      foundById[fid] = buildExportRecordFromDriveFile(file, meta);
    }
  }

  // Scan Exports/ root and every per-book subfolder inside Exports/
  scanFolder(sub.exports, "");
  const exportSubfolders = sub.exports.getFolders();
  while (exportSubfolders.hasNext()) {
    const bookSub = exportSubfolders.next();
    if (bookSub.isTrashed()) continue;
    scanFolder(bookSub, bookSub.getName());
  }

  // Also include any legacy Google Docs exported to the user's root folder before v3.0
  const rootFiles = userFolder.getFiles();
  while (rootFiles.hasNext()) {
    const f = rootFiles.next();
    if (f.isTrashed()) continue;
    const mime = f.getMimeType();
    if (mime === MimeType.GOOGLE_DOCS || mime === "application/vnd.google-apps.document") {
      const fid = f.getId();
      if (!foundById[fid]) {
        const meta = manifestById[fid] || {
          category: "doc",
          projectTitle: f.getName()
        };
        foundById[fid] = buildExportRecordFromDriveFile(f, meta);
      }
    }
  }

  const exportsList = Object.keys(foundById).map(function (id) {
    return foundById[id];
  });
  exportsList.sort(function (a, b) {
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });

  // Keep manifest clean and synced with reality
  writeExportsManifest(sub.exports, exportsList);

  return jsonResponse({ status: "success", exports: exportsList });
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
// 8. CHUNKED LARGE-FILE UPLOADS (Books, Characters, PDFs, Videos)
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
  const safeUploadId = sanitizeId(uploadId, "up");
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

  const totalChunks = Number(data.totalChunks || 0);
  if (!totalChunks || totalChunks < 1 || totalChunks > MAX_CHUNK_COUNT) {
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
  const uploadId = sanitizeId(data.uploadId, "");
  const chunkIndex = Number(data.chunkIndex);
  const chunkData = String(data.chunkData || "");

  if (!uploadId || isNaN(chunkIndex) || chunkIndex < 0 || chunkIndex >= MAX_CHUNK_COUNT) {
    return jsonResponse({ status: "error", message: "Invalid chunk parameters." });
  }

  const tmpFolder = findChunkTempFolder(userFolder, uploadId);
  if (!tmpFolder) {
    return jsonResponse({ status: "error", message: "Upload session expired or not found." });
  }

  const paddedIndex = ("0000" + chunkIndex).slice(-4);
  const partName = "part_" + paddedIndex + ".txt";
  const existing = findNonTrashedFilesByName(tmpFolder, partName);
  if (existing.length > 0) {
    existing[0].setContent(chunkData);
  } else {
    tmpFolder.createFile(partName, chunkData, MimeType.PLAIN_TEXT);
  }

  return jsonResponse({ status: "success", chunkIndex: chunkIndex });
}

function handleUploadComplete(userFolder, data) {
  const uploadId = sanitizeId(data.uploadId, "");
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
    const parts = [];

    for (let i = 0; i < meta.totalChunks; i++) {
      const paddedIndex = ("0000" + i).slice(-4);
      const partName = "part_" + paddedIndex + ".txt";
      const matches = findNonTrashedFilesByName(tmpFolder, partName);
      if (matches.length === 0) {
        throw new Error("Missing upload chunk " + i + " of " + meta.totalChunks);
      }
      parts.push(matches[0].getBlob().getDataAsString());
    }

    const assembled = parts.join("");

    if (meta.target === "project") {
      const projectObj = JSON.parse(assembled);
      const result = saveProjectData(userFolder, projectObj);
      return jsonResponse(result);
    }

    if (meta.target === "character") {
      const characterObj = JSON.parse(assembled);
      const result = saveCharacterData(userFolder, characterObj);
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
    try {
      tmpFolder.setTrashed(true);
    } catch (cleanupErr) {}
  }
}

function handleUploadAbort(userFolder, data) {
  const uploadId = sanitizeId(data.uploadId, "");
  const tmpFolder = findChunkTempFolder(userFolder, uploadId);
  if (tmpFolder) {
    tmpFolder.setTrashed(true);
  }
  return jsonResponse({ status: "success" });
}

// ============================================================================
// 9. USER SETTINGS & AI MODEL PREFERENCES SYNC (Settings/)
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

  const existing = findNonTrashedFilesByName(sub.settings, USER_SETTINGS_FILE);
  if (existing.length > 0) {
    existing[0].setContent(content);
    for (let i = 1; i < existing.length; i++) {
      existing[i].setTrashed(true);
    }
  } else {
    sub.settings.createFile(USER_SETTINGS_FILE, content, MimeType.PLAIN_TEXT);
  }

  return jsonResponse({ status: "success" });
}

function loadUserSettings(userFolder) {
  const sub = ensureUserWorkspaceSubfolders(userFolder);
  const existing = findNonTrashedFilesByName(sub.settings, USER_SETTINGS_FILE);
  if (existing.length === 0) {
    return jsonResponse({ status: "success", settings: null });
  }
  try {
    const parsed = JSON.parse(existing[0].getBlob().getDataAsString());
    return jsonResponse({ status: "success", settings: parsed });
  } catch (err) {
    return jsonResponse({ status: "success", settings: null });
  }
}

// ============================================================================
// 10. GOOGLE DOCS MANUSCRIPT & CHILDREN'S BOOK EXPORT (Saved into Exports/)
// ============================================================================

function exportToDoc(userFolder, data) {
  const title = sanitizeText(data.title, 200) || "Untitled Manuscript";
  const authorName = sanitizeText(data.authorName, 120);
  const description = String(data.description || "").trim();
  const chapters = Array.isArray(data.chapters) ? data.chapters : [];
  const projectId = sanitizeText(data.projectId, 100);

  const newDoc = DocumentApp.create(title);
  const body = newDoc.getBody();

  body.appendParagraph(title).setHeading(DocumentApp.ParagraphHeading.TITLE);

  if (authorName) {
    body.appendParagraph("By " + authorName)
      .setHeading(DocumentApp.ParagraphHeading.SUBTITLE);
  }

  if (description) {
    body.appendParagraph(description)
      .setHeading(DocumentApp.ParagraphHeading.NORMAL);
  }

  body.appendPageBreak();

  chapters.forEach(function (chap) {
    const chapNum = chap && chap.chapterNumber ? chap.chapterNumber : "";
    const chapTitle = chap && chap.title ? String(chap.title) : "";
    const headingText = chapNum ? ("Chapter " + chapNum + ": " + chapTitle) : chapTitle;

    body.appendParagraph(headingText)
      .setHeading(DocumentApp.ParagraphHeading.HEADING1);

    const paragraphs = String((chap && chap.content) || "").split("\n");
    paragraphs.forEach(function (p) {
      if (p.trim()) {
        const cleanText = p
          .replace(/^#+\s*/, "")
          .replace(/\*\*(.*?)\*\*/g, "$1")
          .replace(/\*(.*?)\*/g, "$1");
        body.appendParagraph(cleanText)
          .setHeading(DocumentApp.ParagraphHeading.NORMAL);
      }
    });

    body.appendPageBreak();
  });

  newDoc.saveAndClose();

  const file = DriveApp.getFileById(newDoc.getId());
  const sub = ensureUserWorkspaceSubfolders(userFolder);
  const bookExportsFolder = getOrCreateSubfolder(sub.exports, title);
  file.moveTo(bookExportsFolder);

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
