const DB_NAME = 'kompost';
const DB_VERSION = 1;
let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB ist nicht verfügbar.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if (!db.objectStoreNames.contains('profiles')) db.createObjectStore('profiles', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('submissions')) {
        const store = db.createObjectStore('submissions', { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt');
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error || new Error('Datenbank konnte nicht geöffnet werden.'));
  });
  return dbPromise;
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaktion abgebrochen'));
  });
}

export async function kvGet(key, fallback = null) {
  const db = await openDB();
  const tx = db.transaction('kv', 'readonly');
  const result = await requestResult(tx.objectStore('kv').get(key));
  return result === undefined ? fallback : result;
}

export async function kvSet(key, value) {
  const db = await openDB();
  const tx = db.transaction('kv', 'readwrite');
  tx.objectStore('kv').put(value, key);
  await transactionDone(tx);
}

export async function kvDel(key) {
  const db = await openDB();
  const tx = db.transaction('kv', 'readwrite');
  tx.objectStore('kv').delete(key);
  await transactionDone(tx);
}

export async function profilesAll() {
  const db = await openDB();
  const tx = db.transaction('profiles', 'readonly');
  return requestResult(tx.objectStore('profiles').getAll());
}

export async function profilePut(profile) {
  const db = await openDB();
  const tx = db.transaction('profiles', 'readwrite');
  tx.objectStore('profiles').put(profile);
  await transactionDone(tx);
}

export async function profileDelete(id) {
  const db = await openDB();
  const tx = db.transaction('profiles', 'readwrite');
  tx.objectStore('profiles').delete(id);
  await transactionDone(tx);
}

export async function submissionsAll() {
  const db = await openDB();
  const tx = db.transaction('submissions', 'readonly');
  return requestResult(tx.objectStore('submissions').getAll());
}

export async function submissionPut(submission) {
  const db = await openDB();
  const tx = db.transaction('submissions', 'readwrite');
  tx.objectStore('submissions').put(submission);
  await transactionDone(tx);
}

export async function submissionDelete(id) {
  const db = await openDB();
  const tx = db.transaction('submissions', 'readwrite');
  tx.objectStore('submissions').delete(id);
  await transactionDone(tx);
}

export async function clearStore(name) {
  const db = await openDB();
  const tx = db.transaction(name, 'readwrite');
  tx.objectStore(name).clear();
  await transactionDone(tx);
}

export async function clearAllData() {
  await Promise.all([clearStore('kv'), clearStore('profiles'), clearStore('submissions')]);
}

export async function requestPersistentStorage() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      const already = navigator.storage.persisted ? await navigator.storage.persisted() : false;
      if (!already) await navigator.storage.persist();
    }
  } catch (error) {
    /* optional */
  }
}
