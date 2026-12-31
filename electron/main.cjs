const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const crypto = require('crypto');
const ElectronSqliteEngine = require('./sqliteEngine.cjs');

let mainWindow = null;
let dbEngine = null;

// Local offline session state (require login on every app launch)
let currentAuthUser = null;

// Public key (ONLY public key — never private key) for verifying air-gapped Ed25519 offline licenses
const ENV_PUBLIC_KEY = process.env.OFFLINE_LICENSE_PUBLIC_KEY || process.env.VITE_OFFLINE_LICENSE_PUBLIC_KEY || '';

function hashLocalPassword(password, saltHex = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(String(password), Buffer.from(saltHex, 'hex'), 64).toString('hex');
  return { saltHex, hashHex: derived };
}

function verifyLocalPassword(password, saltHex, expectedHashHex) {
  if (!password || !saltHex || !expectedHashHex) return false;
  try {
    const derived = crypto.scryptSync(String(password), Buffer.from(saltHex, 'hex'), 64);
    const expected = Buffer.from(expectedHashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function sanitizeUser(record) {
  if (!record) return null;
  return {
    uid: record.uid || record.id,
    email: record.email || null,
    displayName: record.displayName || 'Offline Administrator',
    role: record.role === 'staff' ? 'staff' : 'admin',
    isLocalUser: true,
    activationKey: record.activationKey || undefined
  };
}

function verifyEd25519SignedToken(token, publicKeyPemOverride) {
  const pemRaw = (publicKeyPemOverride || ENV_PUBLIC_KEY || '').replace(/\\n/g, '\n').trim();
  if (!pemRaw) {
    return { valid: false, error: 'Offline public key is not configured on this installation.' };
  }
  if (typeof token !== 'string' || !token.startsWith('SA1.')) {
    return { valid: false, error: 'Invalid offline license token format.' };
  }
  const parts = token.trim().split('.');
  if (parts.length !== 3) {
    return { valid: false, error: 'Malformed offline license token.' };
  }
  try {
    const payloadB64 = parts[1];
    const sigB64 = parts[2];
    const payloadBytes = Buffer.from(payloadB64, 'base64url');
    const sigBytes = Buffer.from(sigB64, 'base64url');
    const isValid = crypto.verify(null, payloadBytes, pemRaw, sigBytes);
    if (!isValid) {
      return { valid: false, error: 'Offline license signature verification failed.' };
    }
    const payload = JSON.parse(payloadBytes.toString('utf8'));
    if (!payload || !payload.email || !payload.activationKey) {
      return { valid: false, error: 'Offline license payload is incomplete.' };
    }
    if (payload.expiresAt && Date.parse(payload.expiresAt) < Date.now()) {
      return { valid: false, error: 'This offline license has expired.' };
    }
    return { valid: true, payload };
  } catch (err) {
    return { valid: false, error: err?.message || 'Failed to verify offline license token.' };
  }
}

function createWindow() {
  const userDataPath = app.getPath('userData');
  dbEngine = new ElectronSqliteEngine(userDataPath);

  mainWindow = new BrowserWindow({
    width: 1366,
    height: 868,
    minWidth: 1024,
    minHeight: 700,
    title: 'Smart Accounting (AI Edition) - Offline Desktop',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.setMenuBarVisibility(false);

  const isDev = process.env.NODE_ENV === 'development' || !app.isPackaged;
  if (isDev && process.env.ELECTRON_START_URL) {
    mainWindow.loadURL(process.env.ELECTRON_START_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function notifyCollectionChange(collection) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(`db:change:${collection}`, { updated: true });
  }
}

function setupIpcHandlers() {
  ipcMain.handle('db:getDocuments', async (_event, { collection, conditions, order, limit }) => {
    return dbEngine.getDocuments(collection, conditions, order, limit);
  });

  ipcMain.handle('db:getDocument', async (_event, { collection, id }) => {
    return dbEngine.getDocument(collection, id);
  });

  ipcMain.handle('db:addDocument', async (_event, { collection, data }) => {
    const res = dbEngine.addDocument(collection, data);
    notifyCollectionChange(collection);
    return res;
  });

  ipcMain.handle('db:setDocument', async (_event, { collection, id, data }) => {
    dbEngine.setDocument(collection, id, data);
    notifyCollectionChange(collection);
    return true;
  });

  ipcMain.handle('db:updateDocument', async (_event, { collection, id, data }) => {
    dbEngine.updateDocument(collection, id, data);
    notifyCollectionChange(collection);
    return true;
  });

  ipcMain.handle('db:deleteDocument', async (_event, { collection, id }) => {
    dbEngine.deleteDocument(collection, id);
    notifyCollectionChange(collection);
    return true;
  });

  ipcMain.handle('db:deleteDocuments', async (_event, { collection, conditions }) => {
    const count = dbEngine.deleteDocuments(collection, conditions);
    notifyCollectionChange(collection);
    return count;
  });

  ipcMain.handle('db:batchWrite', async (_event, { operations }) => {
    dbEngine.batchWrite(operations);
    const affectedCollections = new Set(operations.map((op) => op.collection));
    affectedCollections.forEach(notifyCollectionChange);
    return true;
  });

  ipcMain.handle('db:getPaths', async () => {
    return dbEngine.getPaths();
  });

  ipcMain.handle('db:openDataFolder', async () => {
    const { dbDir, userDataPath } = dbEngine.getPaths();
    const resolvedDbDir = path.resolve(dbDir);
    const resolvedRoot = path.resolve(userDataPath);
    if (!resolvedDbDir.startsWith(resolvedRoot + path.sep)) {
      return { success: false, error: 'Refused to open path outside application data directory.' };
    }
    const errMsg = await shell.openPath(resolvedDbDir);
    if (errMsg) return { success: false, error: errMsg };
    return { success: true, path: resolvedDbDir };
  });

  ipcMain.handle('db:backupDatabase', async () => {
    return dbEngine.backupDatabase();
  });

  ipcMain.handle('db:saveBackupDialog', async () => {
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: 'Save Smart Accounting Local Backup',
      defaultPath: dbEngine.buildBackupFilename(),
      filters: [{ name: 'Smart Accounting Backup', extensions: ['db', 'json'] }]
    });
    if (canceled || !filePath) {
      return { success: false, canceled: true, filename: '' };
    }
    return dbEngine.exportBackupToFile(filePath);
  });

  ipcMain.handle('db:openRestoreDialog', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'Restore Smart Accounting Backup',
      properties: ['openFile'],
      filters: [{ name: 'Smart Accounting Backup', extensions: ['db', 'json'] }]
    });
    if (canceled || !filePaths || filePaths.length === 0) {
      return { success: false, canceled: true };
    }
    const res = dbEngine.restoreBackupFromFile(filePaths[0]);
    if (res.success) {
      Object.keys(dbEngine.data).forEach(notifyCollectionChange);
    }
    return res;
  });

  ipcMain.handle('db:restoreDatabase', async (_event, { data }) => {
    const res = dbEngine.restoreDatabase(data);
    if (res.success) {
      Object.keys(dbEngine.data).forEach(notifyCollectionChange);
    }
    return res;
  });

  ipcMain.handle('db:importFromFirebase', async (_event, { data }) => {
    const res = dbEngine.importFromFirebase(data);
    if (res.success) {
      Object.keys(data).forEach(notifyCollectionChange);
    }
    return res;
  });

  ipcMain.handle('db:exportDatabase', async () => {
    return dbEngine.backupDatabase();
  });

  // License handlers
  ipcMain.handle('license:getStatus', async () => {
    const allLicenses = dbEngine.getDocuments('licenses');
    const active = allLicenses
      .filter((l) => l && l.status !== 'revoked')
      .sort((a, b) => String(b.activatedAt || '').localeCompare(String(a.activatedAt || '')))[0];
    if (!active) return null;
    return {
      id: active.id,
      email: active.email,
      displayName: active.displayName,
      role: active.role === 'staff' ? 'staff' : 'admin',
      activationKey: active.activationKey,
      verificationType: active.verificationType || 'online-once',
      activatedAt: active.activatedAt,
      expiresAt: active.expiresAt || null
    };
  });

  ipcMain.handle('license:activateOffline', async (_event, payload) => {
    const {
      uid,
      email,
      displayName,
      role,
      password,
      activationKey,
      verificationType,
      signedToken,
      publicKeyPem
    } = payload || {};

    let resolvedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    let resolvedKey = typeof activationKey === 'string' ? activationKey.trim().toUpperCase() : '';
    let resolvedDisplayName = typeof displayName === 'string' && displayName.trim() ? displayName.trim() : '';
    let resolvedRole = role === 'staff' ? 'staff' : 'admin';
    let resolvedUid = typeof uid === 'string' && uid.trim() ? uid.trim() : '';
    let expiresAt = null;
    let verifiedMode = verificationType === 'airgapped-signed' ? 'airgapped-signed' : 'online-once';

    if (verifiedMode === 'airgapped-signed') {
      const check = verifyEd25519SignedToken(signedToken, publicKeyPem);
      if (!check.valid) {
        throw new Error(check.error || 'Invalid signed offline license.');
      }
      const p = check.payload;
      const tokenEmail = String(p.email || '').trim().toLowerCase();
      if (resolvedEmail && tokenEmail !== resolvedEmail) {
        throw new Error('This offline license file is not assigned to this Email ID.');
      }
      resolvedEmail = tokenEmail;
      resolvedKey = String(p.activationKey || '').trim().toUpperCase();
      resolvedDisplayName = String(p.displayName || resolvedDisplayName || resolvedEmail.split('@')[0]).trim();
      resolvedRole = p.role === 'staff' ? 'staff' : 'admin';
      resolvedUid = String(p.uid || resolvedUid || `offline_${crypto.createHash('sha256').update(resolvedEmail).digest('hex').slice(0, 16)}`);
      expiresAt = p.expiresAt || null;
    }

    if (!resolvedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(resolvedEmail)) {
      throw new Error('Please enter a valid Email ID.');
    }
    if (!resolvedKey) {
      throw new Error('Activation key is missing.');
    }
    if (!password || String(password).length < 6) {
      throw new Error('Password must be at least 6 characters long.');
    }

    const finalUid =
      resolvedUid || `offline_${crypto.createHash('sha256').update(resolvedEmail).digest('hex').slice(0, 16)}`;
    const nowIso = new Date().toISOString();
    const { saltHex, hashHex } = hashLocalPassword(password);

    // Save local user with salted scrypt password hash (never store plaintext password)
    const userRecord = {
      id: finalUid,
      uid: finalUid,
      email: resolvedEmail,
      displayName: resolvedDisplayName || resolvedEmail.split('@')[0],
      role: resolvedRole,
      activationKey: resolvedKey,
      suspended: false,
      passwordSalt: saltHex,
      passwordHash: hashHex,
      activatedAt: nowIso,
      createdAt: nowIso
    };
    dbEngine.setDocument('users', finalUid, userRecord);

    // Save active license metadata locally on PC
    dbEngine.setDocument('licenses', resolvedKey, {
      id: resolvedKey,
      activationKey: resolvedKey,
      email: resolvedEmail,
      displayName: userRecord.displayName,
      role: resolvedRole,
      uid: finalUid,
      status: 'activated',
      verificationType: verifiedMode,
      activatedAt: nowIso,
      expiresAt
    });

    notifyCollectionChange('users');
    notifyCollectionChange('licenses');

    currentAuthUser = sanitizeUser(userRecord);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('auth:stateChanged', currentAuthUser);
    }
    return currentAuthUser;
  });

  // Auth handlers
  ipcMain.handle('auth:getAuthUser', async () => {
    return currentAuthUser;
  });

  ipcMain.handle('auth:signInLocal', async (_event, { email, password }) => {
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanPassword = typeof password === 'string' ? password : '';

    // Allow Demo Mode (Educational Mode) without license
    if (cleanEmail === 'demo@smartaccounting.local' && cleanPassword === 'demo') {
      currentAuthUser = {
        uid: 'demo_offline_user',
        email: 'demo@smartaccounting.local',
        displayName: 'Demo Workspace',
        role: 'admin',
        isLocalUser: true
      };
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('auth:stateChanged', currentAuthUser);
      }
      return currentAuthUser;
    }

    const users = dbEngine.getDocuments('users');
    const matched = users.find((u) => (u.email || '').toLowerCase().trim() === cleanEmail);

    if (users.length === 0) {
      throw new Error('No license is activated on this PC yet. Please click "Activate New License Key" first.');
    }

    if (!matched) {
      throw new Error('This Email ID is not activated on this PC. Please activate your license key first.');
    }

    if (matched.suspended) {
      throw new Error('This local account has been suspended.');
    }

    if (matched.passwordSalt && matched.passwordHash) {
      const ok = verifyLocalPassword(cleanPassword, matched.passwordSalt, matched.passwordHash);
      if (!ok) {
        throw new Error('Invalid password. Please try again.');
      }
    }

    currentAuthUser = sanitizeUser(matched);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('auth:stateChanged', currentAuthUser);
    }
    return currentAuthUser;
  });

  ipcMain.handle('auth:signOut', async () => {
    currentAuthUser = null;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('auth:stateChanged', null);
    }
    return true;
  });
}

app.whenReady().then(() => {
  setupIpcHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
