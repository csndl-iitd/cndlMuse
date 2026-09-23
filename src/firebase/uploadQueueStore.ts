/**
 * Persistent queue of recordings still waiting to reach Firebase Storage/Firestore. Keyed by
 * xdf fileName (unique per recording already). Job records are tiny — the actual bytes live in
 * OPFS (recording/opfsFiles.ts) until upload succeeds, so this store never holds file contents,
 * just enough metadata to resume uploading after a reload.
 */

export interface UploadJobMetadata {
  experimentName: string;
  subjectName: string;
  subjectId: string;
  sessionId: string;
  deviceName: string | null;
  protocol: string | null;
  presetCode: string | null;
  createdAtIso: string;
  xdfSizeBytes: number;
  webcamSizeBytes?: number;
}

export interface UploadJob {
  fileName: string;
  webcamFileName?: string;
  metadata: UploadJobMetadata;
  attempts: number;
  lastError?: string;
}

const DB_NAME = "cndlmuse-upload-queue";
const STORE_NAME = "jobs";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE_NAME, { keyPath: "fileName" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function putUploadJob(job: UploadJob): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(job);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function deleteUploadJob(fileName: string): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(fileName);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function getAllUploadJobs(): Promise<UploadJob[]> {
  const db = await openDb();
  try {
    return await new Promise<UploadJob[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve(req.result as UploadJob[]);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}
