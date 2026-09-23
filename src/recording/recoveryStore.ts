/**
 * A single-key IndexedDB pointer marking "a recording is currently in progress." Written when
 * recording starts, cleared on a clean stop. If it's still there on the next app load, the
 * previous session ended without calling stop() — a crash or refresh mid-recording — and the
 * OPFS file it names is the thing that needs recovering.
 */

const DB_NAME = "cndlmuse-recording";
const STORE_NAME = "recovery";
const KEY = "current";

export interface RecoveryPointer {
  fileName: string;
  startedAtIso: string;
  /** Set once webcam capture actually starts (which may be mid-recording, or never) — updated
   * via a second setRecoveryPointer() call, not necessarily present from the first write. */
  webcamFileName?: string;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE_NAME);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function setRecoveryPointer(pointer: RecoveryPointer): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(pointer, KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function clearRecoveryPointer(): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function getRecoveryPointer(): Promise<RecoveryPointer | null> {
  const db = await openDb();
  try {
    return await new Promise<RecoveryPointer | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(KEY);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}
