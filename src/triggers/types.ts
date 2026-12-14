export type TriggerSource = "manual" | "serial" | "websocket" | "system" | "admin" | "study";

export interface TriggerEvent {
  id: string;
  label: string;
  source: TriggerSource;
  /** Date.now() at receipt. */
  absTimeMs: number;
  /** Seconds since the device stream started at the moment this trigger was received, or
   * null if no stream was active. Fixed at emit time — doesn't get recomputed against a
   * later (e.g. post-reconnect) stream start. */
  relTimeSec: number | null;
}
