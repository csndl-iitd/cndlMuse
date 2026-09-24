import { type FirebaseApp } from "firebase/app";
import { deleteObject, getBytes, getStorage, ref, uploadBytes } from "firebase/storage";

/**
 * Storage paths are deliberately flat (`recordings/<fileName>`) with no ownerUid segment — an
 * earlier decision to keep paths guessable/simple. Ownership for security-rule purposes instead
 * lives in the object's customMetadata, set at upload time.
 */
export function storagePathFor(fileName: string): string {
  return `recordings/${fileName}`;
}

export async function uploadRecordingFile(
  app: FirebaseApp,
  fileName: string,
  file: Blob,
  contentType: string,
  ownerUid: string,
): Promise<string> {
  const storage = getStorage(app);
  const path = storagePathFor(fileName);
  const fileRef = ref(storage, path);
  await uploadBytes(fileRef, file, { contentType, customMetadata: { ownerUid } });
  return path;
}

const MAX_DOWNLOAD_BYTES = 500 * 1024 * 1024; // generous cap; real recordings are far smaller

export async function downloadRecordingFile(app: FirebaseApp, storagePath: string): Promise<Uint8Array> {
  const storage = getStorage(app);
  const buffer = await getBytes(ref(storage, storagePath), MAX_DOWNLOAD_BYTES);
  return new Uint8Array(buffer);
}

/** Admin-only per security rules — used by the export dashboard's "Delete files" action. */
export async function deleteRecordingFile(app: FirebaseApp, storagePath: string): Promise<void> {
  const storage = getStorage(app);
  await deleteObject(ref(storage, storagePath)).catch((err) => {
    // Already gone is fine (e.g. a retry after a partial earlier delete) — anything else
    // should still surface to the caller.
    if ((err as { code?: string }).code !== "storage/object-not-found") throw err;
  });
}
