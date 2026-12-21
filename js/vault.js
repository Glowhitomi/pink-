(function (global) {
  'use strict';

  var DB_NAME = 'pinkdesk_vault_v1';
  var DB_VERSION = 1;
  var STORE_NAME = 'files';

  var dbPromise = null;
  var memoryFallback = {};

  function hasIndexedDb() {
    return typeof global.indexedDB !== 'undefined';
  }

  function openDb() {
    if (!hasIndexedDb()) {
      return Promise.resolve(null);
    }
    if (dbPromise) {
      return dbPromise;
    }
    dbPromise = new Promise(function (resolve) {
      try {
        var req = global.indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = function (event) {
          var db = event.target.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          }
        };
        req.onsuccess = function (event) {
          resolve(event.target.result);
        };
        req.onerror = function () {
          resolve(null);
        };
      } catch (err) {
        resolve(null);
      }
    });
    return dbPromise;
  }

  function saveBlob(id, blob) {
    if (!id || !blob) {
      return Promise.resolve({ persistent: false });
    }
    memoryFallback[id] = blob;
    return openDb().then(function (db) {
      if (!db) {
        return { persistent: false };
      }
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(STORE_NAME, 'readwrite');
          var store = tx.objectStore(STORE_NAME);
          store.put({ id: id, blob: blob, savedAt: new Date().toISOString() });
          tx.oncomplete = function () {
            resolve({ persistent: true });
          };
          tx.onerror = function () {
            resolve({ persistent: false });
          };
        } catch (err) {
          resolve({ persistent: false });
        }
      });
    });
  }

  function getBlob(id) {
    if (!id) {
      return Promise.resolve(null);
    }
    if (memoryFallback[id]) {
      return Promise.resolve(memoryFallback[id]);
    }
    return openDb().then(function (db) {
      if (!db) {
        return null;
      }
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(STORE_NAME, 'readonly');
          var store = tx.objectStore(STORE_NAME);
          var req = store.get(id);
          req.onsuccess = function () {
            var record = req.result;
            if (record && record.blob) {
              memoryFallback[id] = record.blob;
              resolve(record.blob);
            } else {
              resolve(null);
            }
          };
          req.onerror = function () {
            resolve(null);
          };
        } catch (err) {
          resolve(null);
        }
      });
    });
  }

  function deleteBlobs(ids) {
    var list = Array.isArray(ids) ? ids.filter(Boolean) : [];
    if (!list.length) {
      return Promise.resolve();
    }
    list.forEach(function (id) {
      delete memoryFallback[id];
    });
    return openDb().then(function (db) {
      if (!db) {
        return;
      }
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(STORE_NAME, 'readwrite');
          var store = tx.objectStore(STORE_NAME);
          list.forEach(function (id) {
            store.delete(id);
          });
          tx.oncomplete = function () {
            resolve();
          };
          tx.onerror = function () {
            resolve();
          };
        } catch (err) {
          resolve();
        }
      });
    });
  }

  function clearAll() {
    memoryFallback = {};
    return openDb().then(function (db) {
      if (!db) {
        return;
      }
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).clear();
          tx.oncomplete = function () {
            resolve();
          };
          tx.onerror = function () {
            resolve();
          };
        } catch (err) {
          resolve();
        }
      });
    });
  }

  function classifyFile(file) {
    var name = String((file && file.name) || '').toLowerCase();
    var type = String((file && file.type) || '').toLowerCase();

    if (type.indexOf('image/') === 0 || /\.(png|jpe?g|gif|webp|svg|bmp|heic)$/.test(name)) {
      return 'image';
    }
    if (type === 'application/pdf' || /\.pdf$/.test(name)) {
      return 'pdf';
    }
    if (
      /\.(docx?)$/.test(name) ||
      type.indexOf('wordprocessingml') !== -1 ||
      type === 'application/msword'
    ) {
      return 'word';
    }
    if (
      /\.(xlsx?|csv)$/.test(name) ||
      type.indexOf('spreadsheetml') !== -1 ||
      type === 'application/vnd.ms-excel' ||
      type === 'text/csv'
    ) {
      return 'excel';
    }
    if (type.indexOf('audio/') === 0 || /\.(webm|mp3|m4a|wav|ogg)$/.test(name)) {
      return 'audio';
    }
    if (type === 'text/html' || /\.(html?|webloc|url)$/.test(name)) {
      return 'web';
    }
    return 'other';
  }

  function formatFileSize(bytes) {
    var num = Number(bytes) || 0;
    if (num < 1024) {
      return num + ' B';
    }
    if (num < 1024 * 1024) {
      return Math.round(num / 1024) + ' KB';
    }
    return (num / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function normalizeWebsiteUrl(raw) {
    var trimmed = String(raw || '').trim();
    if (!trimmed) {
      return '';
    }
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
      trimmed = 'https://' + trimmed;
    }
    if (!/^https?:\/\//i.test(trimmed)) {
      return '';
    }
    if (typeof global.URL === 'function') {
      try {
        var parsed = new global.URL(trimmed);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          return '';
        }
        return parsed.href;
      } catch (err) {
        return '';
      }
    }
    return /^https?:\/\/[^\s/$.?#][^\s]*$/i.test(trimmed) ? trimmed : '';
  }

  /**
   * Extracts a safe http/https URL from desktop shortcut files (.webloc or .url) if present.
   */
  function parseWebShortcut(file) {
    var name = String((file && file.name) || '').toLowerCase();
    if (!/\.(webloc|url)$/.test(name) || typeof file.text !== 'function') {
      return Promise.resolve('');
    }
    return file
      .text()
      .then(function (txt) {
        var match =
          /<string>\s*(https?:\/\/[^<\s]+)\s*<\/string>/i.exec(txt) ||
          /^URL=(https?:\/\/[^\r\n]+)/im.exec(txt);
        return match ? normalizeWebsiteUrl(match[1]) : '';
      })
      .catch(function () {
        return '';
      });
  }

  global.PinkDesk = global.PinkDesk || {};
  global.PinkDesk.vault = {
    saveBlob: saveBlob,
    getBlob: getBlob,
    deleteBlobs: deleteBlobs,
    clearAll: clearAll,
    classifyFile: classifyFile,
    formatFileSize: formatFileSize,
    normalizeWebsiteUrl: normalizeWebsiteUrl,
    parseWebShortcut: parseWebShortcut
  };
})(window);
