import { type FirebaseApp } from "firebase/app";
import { doc, getFirestore, serverTimestamp, setDoc } from "firebase/firestore";
import type { UploadJobMetadata } from "./uploadQueueStore";

export interface SessionDocInput {
  fileName: string;
  ownerUid: string;
  metadata: UploadJobMetadata;
  xdfPath: string;
  webcamPath?: string;
}

/** Doc id = xdf fileName without extension — unique per recording, and an easy join key back
 *  to the Storage objects without needing a query. */
function docIdFor(fileName: string): string {
  return fileName.replace(/\.xdf$/i, "");
}

export async function writeSessionDoc(app: FirebaseApp, input: SessionDocInput): Promise<void> {
  const db = getFirestore(app);
  const ref = doc(db, "sessions", docIdFor(input.fileName));
  await setDoc(ref, {
    ownerUid: input.ownerUid,
    experimentName: input.metadata.experimentName,
    subjectName: input.metadata.subjectName,
    subjectId: input.metadata.subjectId,
    sessionId: input.metadata.sessionId,
    deviceName: input.metadata.deviceName,
    protocol: input.metadata.protocol,
    presetCode: input.metadata.presetCode,
    recordedAt: input.metadata.createdAtIso,
    xdfPath: input.xdfPath,
    xdfSizeBytes: input.metadata.xdfSizeBytes,
    webcamPath: input.webcamPath ?? null,
    webcamSizeBytes: input.metadata.webcamSizeBytes ?? null,
    uploadedAt: serverTimestamp(),
  });
}
