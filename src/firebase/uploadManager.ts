import { readOpfsRecording, deleteOpfsRecording } from "../recording/opfsFiles";
import { ensureAuthForBoot, ensureSignedIn } from "./auth";
import { getFirebaseApp } from "./config";
import { writeSessionDoc } from "./firestore";
import { uploadRecordingFile } from "./storage";
import {
  deleteUploadJob,
  getAllUploadJobs,
  putUploadJob,
  type UploadJob,
  type UploadJobMetadata,
} from "./uploadQueueStore";

const RETRY_INTERVAL_MS = 60_000;

export interface UploadManagerStatus {
  pending: UploadJob[];
  activeFileName: string | null;
  lastError: string | null;
}

type Unsubscribe = () => void;

/**
 * Drives the retry queue: uploads XDF (+ webcam) files to Storage, writes the Firestore session
 * doc, then frees the OPFS copy — all "automatic after stop", with failures simply left in the
 * queue for the next pass rather than surfaced as a hard error, since the recording itself is
 * already safe on disk in OPFS regardless of upload outcome.
 */
class UploadManager {
  private listeners = new Set<(status: UploadManagerStatus) => void>();
  private status: UploadManagerStatus = { pending: [], activeFileName: null, lastError: null };
  private processing = false;
  private started = false;

  onStatusChange(fn: (status: UploadManagerStatus) => void): Unsubscribe {
    this.listeners.add(fn);
    fn(this.status);
    return () => this.listeners.delete(fn);
  }

  private setStatus(patch: Partial<UploadManagerStatus>): void {
    this.status = { ...this.status, ...patch };
    for (const fn of this.listeners) fn(this.status);
  }

  private async refreshPending(): Promise<void> {
    this.setStatus({ pending: await getAllUploadJobs() });
  }

  /** Called once at app boot: resolves the anon-auth lifecycle, then starts the periodic and
   *  online-triggered retry loop. Any recordings left in the queue from a previous session
   *  (including one that crashed) get picked up here too.
   *
   *  Never throws: Firebase being unreachable at boot (unset/misconfigured config URL, offline,
   *  etc.) is expected in some setups and shouldn't be a hard failure — local recording and
   *  download work regardless of whether uploading is currently possible. Every retry attempt
   *  (via processJob's own ensureSignedIn() call) re-resolves the config/auth independently, so
   *  a failure here just means uploads stay queued until connectivity/config is fixed. */
  async start(hasOrphanedRecording: boolean): Promise<void> {
    if (this.started) return;
    this.started = true;

    try {
      await ensureAuthForBoot(hasOrphanedRecording);
    } catch (err) {
      this.setStatus({ lastError: describeError(err) });
    }
    await this.refreshPending().catch(() => {});

    window.addEventListener("online", () => void this.processQueue());
    setInterval(() => void this.processQueue(), RETRY_INTERVAL_MS);
    void this.processQueue();
  }

  async enqueue(fileName: string, webcamFileName: string | undefined, metadata: UploadJobMetadata): Promise<void> {
    const job: UploadJob = { fileName, webcamFileName, metadata, attempts: 0 };
    await putUploadJob(job);
    await this.refreshPending();
    void this.processQueue();
  }

  async processQueue(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      const jobs = await getAllUploadJobs();
      for (const job of jobs) {
        await this.processJob(job);
      }
    } catch (err) {
      // Only reachable if getAllUploadJobs() itself failed (e.g. IndexedDB unavailable) —
      // per-job failures are caught inside processJob and never propagate here.
      this.setStatus({ lastError: describeError(err) });
    } finally {
      this.processing = false;
      this.setStatus({ activeFileName: null });
      await this.refreshPending().catch(() => {});
    }
  }

  private async processJob(job: UploadJob): Promise<void> {
    this.setStatus({ activeFileName: job.fileName });
    try {
      const app = await getFirebaseApp();
      const user = await ensureSignedIn(app);

      const xdfFile = await readOpfsRecording(job.fileName);
      const xdfPath = await uploadRecordingFile(app, job.fileName, xdfFile, "application/octet-stream", user.uid);

      let webcamPath: string | undefined;
      if (job.webcamFileName) {
        const webcamFile = await readOpfsRecording(job.webcamFileName);
        webcamPath = await uploadRecordingFile(app, job.webcamFileName, webcamFile, "video/webm", user.uid);
      }

      await writeSessionDoc(app, {
        fileName: job.fileName,
        ownerUid: user.uid,
        metadata: job.metadata,
        xdfPath,
        webcamPath,
      });

      await deleteOpfsRecording(job.fileName);
      if (job.webcamFileName) await deleteOpfsRecording(job.webcamFileName);
      await deleteUploadJob(job.fileName);
      this.setStatus({ lastError: null });
    } catch (err) {
      const message = describeError(err);
      await putUploadJob({ ...job, attempts: job.attempts + 1, lastError: message });
      this.setStatus({ lastError: `${job.fileName}: ${message}` });
      // Leave it queued — the next processQueue() pass (periodic, online event, or manual
      // retry) will try again. No backoff beyond the fixed retry interval: upload volume here
      // is low (one job per stopped recording), so simplicity wins over a real backoff curve.
    }
  }
}

function describeError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export const uploadManager = new UploadManager();
