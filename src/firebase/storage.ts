import { type FirebaseApp } from "firebase/app";
import { getStorage, ref, uploadBytes } from "firebase/storage";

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
