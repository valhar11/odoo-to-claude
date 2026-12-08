// Access to the base folder chosen by the user (File System Access API).
// The directory handle lives in this extension's IndexedDB; the browser never gives the absolute
// path, which the user types once in the options (it is needed by the deep links).
(function (root) {
  const O2C = (root.O2C = root.O2C || {});
  const fsx = (O2C.fs = O2C.fs || {});

  function openDb() {
    return new Promise(function (resolve, reject) {
      const request = indexedDB.open('odoo-to-claude', 1);
      request.onupgradeneeded = function () {
        request.result.createObjectStore('handles');
      };
      request.onsuccess = function () {
        resolve(request.result);
      };
      request.onerror = function () {
        reject(request.error);
      };
    });
  }

  async function withStore(mode, fn) {
    const db = await openDb();
    try {
      return await new Promise(function (resolve, reject) {
        const tx = db.transaction('handles', mode);
        const result = fn(tx.objectStore('handles'));
        tx.oncomplete = function () {
          resolve(result && 'result' in result ? result.result : undefined);
        };
        tx.onerror = function () {
          reject(tx.error);
        };
        tx.onabort = function () {
          reject(tx.error);
        };
      });
    } finally {
      db.close();
    }
  }

  fsx.saveBaseHandle = function (handle) {
    return withStore('readwrite', function (store) {
      return store.put(handle, 'base');
    });
  };

  fsx.loadBaseHandle = function () {
    return withStore('readonly', function (store) {
      return store.get('base');
    });
  };

  fsx.clearBaseHandle = function () {
    return withStore('readwrite', function (store) {
      return store.delete('base');
    });
  };

  // 'granted' | 'prompt' | 'denied' | 'missing'. Tests can force a state with chrome.storage.
  fsx.permissionState = async function (handle, simulate) {
    if (!handle) return 'missing';
    // Tests only: 'prompt-grant' stays 'prompt' until ensurePermission is called.
    if (simulate === 'prompt-grant') return fsx.simulatedGrant ? 'granted' : 'prompt';
    if (simulate) return simulate;
    if (typeof handle.queryPermission !== 'function') return 'granted';
    return handle.queryPermission({ mode: 'readwrite' });
  };

  // Must run inside a user gesture (click) when the state is 'prompt'.
  fsx.ensurePermission = async function (handle, simulate) {
    if (simulate === 'prompt-grant' && handle) {
      fsx.simulatedGrant = true;
      return 'granted';
    }
    const state = await fsx.permissionState(handle, simulate);
    if (state === 'granted' || state === 'missing' || simulate) return state;
    if (typeof handle.requestPermission !== 'function') return state;
    try {
      return await handle.requestPermission({ mode: 'readwrite' });
    } catch (e) {
      return 'prompt';
    }
  };

  // Sub-folder names of the base folder, hidden ones excluded, sorted.
  fsx.listFolders = async function (handle, limit) {
    const names = [];
    const max = limit || 2000;
    for await (const entry of handle.values()) {
      if (entry.kind === 'directory' && entry.name.charAt(0) !== '.') names.push(entry.name);
      if (names.length >= max) break;
    }
    return names.sort(function (a, b) {
      return a.localeCompare(b, undefined, { sensitivity: 'base' });
    });
  };

  // Writes <folder>/.claude-handoff/<fileName> and keeps that directory out of git with its own
  // .gitignore ("*"), so the project repository is never modified.
  // Returns { relativePath, purged }.
  fsx.writeHandoff = async function (baseHandle, folderName, fileName, content, options) {
    const opts = options || {};
    if (!O2C.isHandoffFileName(fileName)) throw new Error('Nom de fichier refusé : ' + fileName);
    let projectDir = baseHandle;
    if (folderName) {
      if (/[\\/]/.test(folderName) || folderName === '.' || folderName === '..') throw new Error('Nom de dossier refusé : ' + folderName);
      // create: false: never create a project folder that does not exist.
      projectDir = await baseHandle.getDirectoryHandle(folderName, { create: false });
    }
    const handoffDir = await projectDir.getDirectoryHandle('.claude-handoff', { create: true });
    let hasIgnore = true;
    try {
      await handoffDir.getFileHandle('.gitignore', { create: false });
    } catch (e) {
      hasIgnore = false;
    }
    if (!hasIgnore) {
      const ignore = await handoffDir.getFileHandle('.gitignore', { create: true });
      const w = await ignore.createWritable();
      await w.write('# Written by the odoo-to-claude browser extension: local context files, never committed.\n*\n');
      await w.close();
    }
    const fileHandle = await handoffDir.getFileHandle(fileName, { create: true });
    const writable = await fileHandle.createWritable();
    try {
      await writable.write(content);
    } finally {
      await writable.close();
    }
    let purged = 0;
    if (opts.retentionDays && opts.retentionDays > 0) {
      purged = await fsx.purgeOld(handoffDir, opts.retentionDays, fileName, opts.now);
    }
    return { relativePath: (folderName ? folderName + '/' : '') + '.claude-handoff/' + fileName, purged: purged };
  };

  // Deletes hand-off files older than `days`, judged by the timestamp in their name. Only names that
  // match the hand-off pattern are considered; anything else in the directory is left alone.
  fsx.purgeOld = async function (handoffDir, days, keepName, now) {
    const limit = (now || Date.now()) - days * 86400000;
    const toDelete = [];
    for await (const entry of handoffDir.values()) {
      if (entry.kind !== 'file' || entry.name === keepName || !O2C.isHandoffFileName(entry.name)) continue;
      const m = entry.name.match(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-/);
      const time = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
      if (!Number.isNaN(time) && time < limit) toDelete.push(entry.name);
    }
    for (const name of toDelete) {
      try {
        await handoffDir.removeEntry(name);
      } catch (e) {
        // A file that cannot be removed is simply kept.
      }
    }
    return toDelete.length;
  };
})(globalThis);
