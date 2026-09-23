import type { MuseDeviceManager } from "../device/MuseDeviceManager";

/** Seconds since the device's stream started, or null if nothing is streaming. */
export function relTimeNow(device: MuseDeviceManager): number | null {
  const start = device.streamStartSec;
  return start != null ? Date.now() / 1000 - start : null;
}
