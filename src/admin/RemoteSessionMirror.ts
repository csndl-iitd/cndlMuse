import { onValue, ref, type Database, type Unsubscribe } from "firebase/database";
import { RingBuffer } from "../buffers/RingBuffer";

export const PRIMARY_EEG_LABELS = ["TP9", "AF7", "AF8", "TP10"] as const;

// 64s at 32Hz — comfortably covers any live-monitoring window the admin chart will show.
const BUFFER_CAPACITY = 32 * 64;

/** Feeds a selected device's decimated EEG chunks (liveSessions/{deviceKey}/eeg) into local
 *  RingBuffers, so the existing TimeSeriesChart component can render them exactly like it
 *  renders this device's own live data — no chart code duplicated for the admin view. */
export class RemoteSessionMirror {
  readonly buffers: Record<(typeof PRIMARY_EEG_LABELS)[number], RingBuffer> = {
    TP9: new RingBuffer(BUFFER_CAPACITY),
    AF7: new RingBuffer(BUFFER_CAPACITY),
    AF8: new RingBuffer(BUFFER_CAPACITY),
    TP10: new RingBuffer(BUFFER_CAPACITY),
  };

  private unsub: Unsubscribe | null = null;

  constructor(
    private readonly db: Database,
    private readonly deviceKey: string,
  ) {}

  start(): void {
    const eegRef = ref(this.db, `liveSessions/${this.deviceKey}/eeg`);
    this.unsub = onValue(eegRef, (snap) => {
      const val = snap.val() as Record<string, { t?: number[]; v?: number[] }> | null;
      if (!val) return;
      for (const label of PRIMARY_EEG_LABELS) {
        const chunk = val[label];
        if (chunk?.t?.length) this.buffers[label].pushMany(chunk.t, chunk.v ?? []);
      }
    });
  }

  dispose(): void {
    this.unsub?.();
  }
}
