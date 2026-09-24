import { type FirebaseApp } from "firebase/app";
import { collection, doc, getDocs, getFirestore, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";
import type { UploadJobMetadata } from "./uploadQueueStore";

export interface SessionDocInput {
  fileName: string;
  ownerUid: string;
  metadata: UploadJobMetadata;
  xdfPath: string;
  webcamPath?: string;
}

export interface SessionDoc {
  id: string;
  ownerUid: string;
  experimentName: string;
  subjectName: string;
  subjectId: string;
  sessionId: string;
  deviceName: string | null;
  protocol: string | null;
  presetCode: string | null;
  recordedAt: string;
  xdfPath: string;
  xdfSizeBytes: number;
  webcamPath: string | null;
  webcamSizeBytes: number | null;
  /** Set once the admin's "Delete files" action has removed the Storage objects — the Firestore
   *  record itself is kept as a permanent log that the session happened (by design, see
   *  ExportDashboard). Storage paths above are left in place as a historical record even after
   *  this is set; they're just no longer fetchable. */
  filesDeletedAt: string | null;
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
    filesDeletedAt: null,
  });
}

/** Admin-only in practice (Firestore rules require isOwner() or isAdmin() to read at all, and
 *  the export dashboard is only ever rendered behind the admin login) — every session doc,
 *  for the export/delete dashboard to group by experiment client-side. */
export async function listAllSessionDocs(app: FirebaseApp): Promise<SessionDoc[]> {
  const db = getFirestore(app);
  const snap = await getDocs(collection(db, "sessions"));
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SessionDoc, "id">) }));
}

export async function markFilesDeleted(app: FirebaseApp, docId: string): Promise<void> {
  const db = getFirestore(app);
  await updateDoc(doc(db, "sessions", docId), {
    filesDeletedAt: new Date().toISOString(),
  });
}

export interface EditableSessionFields {
  experimentName: string;
  subjectName: string;
  subjectId: string;
  sessionId: string;
}

/** Admin-only edit of a session's identifying labels (Firestore rules allow this as long as
 *  ownerUid isn't touched) — doesn't rename the underlying Storage object, which stays keyed to
 *  the original recording filename regardless of later relabeling. */
export async function updateSessionMetadata(
  app: FirebaseApp,
  docId: string,
  fields: EditableSessionFields,
): Promise<void> {
  const db = getFirestore(app);
  await updateDoc(doc(db, "sessions", docId), { ...fields });
}
