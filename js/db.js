/* 肖题拾光 - 本地存储（IndexedDB 封装） */
(function (global) {
  'use strict';

  const DB_NAME = 'xiaoshi_shuati';
  const DB_VERSION = 1;
  const STORE = 'kv';
  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!global.indexedDB) {
        reject(new Error('当前浏览器不支持本地存储，请使用 Chrome / Edge / Safari 新版本'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function () {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('数据库打开失败')); };
    });
    return dbPromise;
  }

  function reqPromise(req) {
    return new Promise(function (resolve, reject) {
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  function txDone(tx) {
    return new Promise(function (resolve, reject) {
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error); };
      tx.onabort = function () { reject(tx.error || new Error('事务已中止')); };
    });
  }

  const DB = {
    async get(key) {
      const db = await openDB();
      return reqPromise(db.transaction(STORE, 'readonly').objectStore(STORE).get(key));
    },
    async set(key, value) {
      const db = await openDB();
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, key);
      await txDone(tx);
      return value;
    },
    async del(key) {
      const db = await openDB();
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(key);
      await txDone(tx);
    },
    async keys() {
      const db = await openDB();
      return reqPromise(db.transaction(STORE, 'readonly').objectStore(STORE).getAllKeys());
    },
    async getMany(keys) {
      const db = await openDB();
      const store = db.transaction(STORE, 'readonly').objectStore(STORE);
      const out = {};
      await Promise.all(keys.map(async function (k) {
        out[k] = await reqPromise(store.get(k));
      }));
      return out;
    },
    async clearAll() {
      const db = await openDB();
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).clear();
      await txDone(tx);
    }
  };

  global.XSDB = DB;
})(window);
