const path = require('path');
const fs = require('fs');

const DEFAULT_COLLECTIONS = [
  'companies',
  'users',
  'ledgers',
  'groups',
  'vouchers',
  'products',
  'stockGroups',
  'units',
  'godowns',
  'costCenters',
  'costCategories',
  'budgets',
  'scenarios',
  'voucher_templates',
  'employees',
  'payheads',
  'payruns',
  'priceLists',
  'settings',
  'licenses',
  'audit_logs'
];

/**
 * Local persistent database engine for Electron Main Process.
 * Stores all accounting records atomically inside the PC's app-data directory.
 */
class ElectronSqliteEngine {
  constructor(userDataPath) {
    this.userDataPath = path.resolve(userDataPath);
    this.dbDir = path.join(this.userDataPath, 'database');
    this.dbPath = path.join(this.dbDir, 'smart_accounting.db');
    this.backupDir = path.join(this.userDataPath, 'backups');
    this.data = this.createEmptyData();
    this.ensureDirectories();
    this.loadDatabase();
  }

  createEmptyData() {
    const empty = {};
    for (const col of DEFAULT_COLLECTIONS) {
      empty[col] = {};
    }
    return empty;
  }

  getPaths() {
    return {
      userDataPath: this.userDataPath,
      dbDir: this.dbDir,
      dbPath: this.dbPath,
      backupDir: this.backupDir
    };
  }

  ensureDirectories() {
    if (!fs.existsSync(this.dbDir)) {
      fs.mkdirSync(this.dbDir, { recursive: true });
    }
    if (!fs.existsSync(this.backupDir)) {
      fs.mkdirSync(this.backupDir, { recursive: true });
    }
  }

  atomicWriteFile(targetPath, content) {
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, content, 'utf8');
    fs.renameSync(tmpPath, targetPath);
  }

  loadDatabase() {
    try {
      if (fs.existsSync(this.dbPath)) {
        const raw = fs.readFileSync(this.dbPath, 'utf8');
        const parsed = JSON.parse(raw);
        this.data = { ...this.createEmptyData(), ...parsed };
      } else {
        this.saveDatabase();
      }
    } catch (err) {
      console.error('Error loading local database file:', err);
      // Try to keep backup copy of unreadable file without silently overwriting it
      try {
        if (fs.existsSync(this.dbPath)) {
          const corruptBackup = path.join(this.backupDir, `corrupt_${Date.now()}.db.bak`);
          fs.copyFileSync(this.dbPath, corruptBackup);
        }
      } catch {
        // Ignore backup error
      }
    }
  }

  saveDatabase() {
    try {
      this.ensureDirectories();
      this.atomicWriteFile(this.dbPath, JSON.stringify(this.data, null, 2));
    } catch (err) {
      console.error('Error saving local database file:', err);
      throw err;
    }
  }

  getDocuments(collectionName, conditions = [], order = null, limitCount = 0) {
    const col = this.data[collectionName] || {};
    let list = Object.values(col);

    if (conditions && conditions.length > 0) {
      list = list.filter((item) => {
        return conditions.every((cond) => {
          const val = item?.[cond.field];
          if (cond.operator === '==') return val === cond.value;
          if (cond.operator === '!=') return val !== cond.value;
          if (cond.operator === '<') return val < cond.value;
          if (cond.operator === '<=') return val <= cond.value;
          if (cond.operator === '>') return val > cond.value;
          if (cond.operator === '>=') return val >= cond.value;
          if (cond.operator === 'in' && Array.isArray(cond.value)) return cond.value.includes(val);
          if (cond.operator === 'array-contains' && Array.isArray(val)) return val.includes(cond.value);
          return true;
        });
      });
    }

    if (order && order.field) {
      list.sort((a, b) => {
        const valA = a?.[order.field];
        const valB = b?.[order.field];
        if (valA < valB) return order.direction === 'desc' ? 1 : -1;
        if (valA > valB) return order.direction === 'desc' ? -1 : 1;
        return 0;
      });
    }

    if (limitCount && limitCount > 0) {
      list = list.slice(0, limitCount);
    }

    return list;
  }

  getDocument(collectionName, id) {
    const col = this.data[collectionName] || {};
    return col[id] || null;
  }

  addDocument(collectionName, docData) {
    if (!this.data[collectionName]) {
      this.data[collectionName] = {};
    }
    const id = docData.id || docData.uid || `doc_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    const full = { ...docData, id };
    this.data[collectionName][id] = full;
    this.saveDatabase();
    return { id };
  }

  setDocument(collectionName, id, docData, skipSave = false) {
    if (!this.data[collectionName]) {
      this.data[collectionName] = {};
    }
    const existing = this.data[collectionName][id] || {};
    this.data[collectionName][id] = { ...existing, ...docData, id };
    if (!skipSave) {
      this.saveDatabase();
    }
  }

  updateDocument(collectionName, id, docData, skipSave = false) {
    this.setDocument(collectionName, id, docData, skipSave);
  }

  deleteDocument(collectionName, id, skipSave = false) {
    if (this.data[collectionName]) {
      delete this.data[collectionName][id];
      if (!skipSave) {
        this.saveDatabase();
      }
    }
  }

  deleteDocuments(collectionName, conditions) {
    const matching = this.getDocuments(collectionName, conditions);
    if (matching.length === 0) return 0;
    matching.forEach((doc) => {
      const id = doc.id || doc.uid;
      if (id) this.deleteDocument(collectionName, id, true);
    });
    this.saveDatabase();
    return matching.length;
  }

  batchWrite(operations) {
    for (const op of operations) {
      if (op.type === 'delete' && op.id) {
        this.deleteDocument(op.collection, op.id, true);
      } else if (op.type === 'set' && op.id) {
        this.setDocument(op.collection, op.id, op.data, true);
      } else if (op.type === 'update' && op.id) {
        this.updateDocument(op.collection, op.id, op.data, true);
      } else if (op.type === 'insert') {
        if (!this.data[op.collection]) this.data[op.collection] = {};
        const id = op.data?.id || op.data?.uid || `doc_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
        this.data[op.collection][id] = { ...op.data, id };
      }
    }
    this.saveDatabase();
  }

  buildBackupFilename() {
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const hh = String(now.getHours()).padStart(2, '0');
    const min = String(now.getMinutes()).padStart(2, '0');
    return `SmartAccounting_Backup_${yyyy}-${mm}-${dd}_${hh}-${min}.db`;
  }

  getRecordCounts() {
    const recordCounts = {};
    for (const [key, val] of Object.entries(this.data)) {
      if (val && typeof val === 'object') {
        recordCounts[key] = Object.keys(val).length;
      }
    }
    return recordCounts;
  }

  backupDatabase() {
    try {
      this.ensureDirectories();
      const filename = this.buildBackupFilename();
      const backupPath = path.join(this.backupDir, filename);

      this.atomicWriteFile(backupPath, JSON.stringify(this.data, null, 2));

      return {
        success: true,
        filename,
        path: backupPath,
        recordCounts: this.getRecordCounts()
      };
    } catch (err) {
      return {
        success: false,
        filename: '',
        error: err.message
      };
    }
  }

  exportBackupToFile(destPath) {
    try {
      const resolvedDest = path.resolve(destPath);
      this.atomicWriteFile(resolvedDest, JSON.stringify(this.data, null, 2));
      return {
        success: true,
        filename: path.basename(resolvedDest),
        path: resolvedDest,
        recordCounts: this.getRecordCounts()
      };
    } catch (err) {
      return {
        success: false,
        filename: '',
        error: err.message
      };
    }
  }

  restoreDatabase(backupContent) {
    try {
      let parsed = backupContent;
      if (typeof backupContent === 'string') {
        parsed = JSON.parse(backupContent);
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Invalid backup structure. Expected a JSON object backup file.');
      }

      // Preserve existing license/user records if missing in imported backup
      const existingLicenses = this.data.licenses || {};
      const existingUsers = this.data.users || {};
      const nextData = { ...this.createEmptyData() };
      for (const [colName, colValue] of Object.entries(parsed)) {
        if (colName === '__proto__' || colName === 'constructor' || colName === 'prototype') continue;
        if (Array.isArray(colValue)) {
          nextData[colName] = {};
          colValue.forEach((item) => {
            if (item && typeof item === 'object') {
              const id = item.id || item.uid || `rest_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
              nextData[colName][id] = { ...item, id };
            }
          });
        } else if (colValue && typeof colValue === 'object') {
          nextData[colName] = { ...colValue };
        }
      }
      if (Object.keys(nextData.licenses || {}).length === 0 && Object.keys(existingLicenses).length > 0) {
        nextData.licenses = existingLicenses;
      }
      if (Object.keys(nextData.users || {}).length === 0 && Object.keys(existingUsers).length > 0) {
        nextData.users = existingUsers;
      }

      // Take a safety snapshot before overwriting
      this.backupDatabase();
      this.data = nextData;
      this.saveDatabase();

      return {
        success: true,
        count: Object.keys(parsed).length,
        restoredCollections: this.getRecordCounts()
      };
    } catch (err) {
      return {
        success: false,
        error: err.message
      };
    }
  }

  restoreBackupFromFile(srcPath) {
    try {
      const resolvedSrc = path.resolve(srcPath);
      const raw = fs.readFileSync(resolvedSrc, 'utf8');
      return this.restoreDatabase(raw);
    } catch (err) {
      return {
        success: false,
        error: err.message
      };
    }
  }

  importFromFirebase(firebaseData) {
    try {
      if (!firebaseData || typeof firebaseData !== 'object') {
        throw new Error('Invalid Firebase export JSON.');
      }
      let total = 0;
      const details = {};
      for (const [colName, items] of Object.entries(firebaseData)) {
        if (colName === '__proto__' || colName === 'constructor' || colName === 'prototype') continue;
        if (!this.data[colName]) {
          this.data[colName] = {};
        }
        if (Array.isArray(items)) {
          items.forEach((item) => {
            if (!item || typeof item !== 'object') return;
            const id = item.id || item.uid || `imp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
            this.data[colName][id] = { ...item, id };
            total++;
          });
          details[colName] = items.length;
        }
      }
      this.saveDatabase();
      return {
        success: true,
        importedCount: total,
        details
      };
    } catch (err) {
      return {
        success: false,
        importedCount: 0,
        error: err.message
      };
    }
  }
}

module.exports = ElectronSqliteEngine;
