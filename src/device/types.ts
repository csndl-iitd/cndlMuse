/** Which muse-jsx client class a device speaks. Not reliably detectable from the BLE
 *  advertised name alone, so the user picks this before scanning. */
export type MuseProtocol = "classic" | "athena";

/** Muse's own naming convention: classic devices advertise as "Muse-XXXX", Athena as "MuseS-XXXX". */
export function detectProtocolFromName(name: string | null): MuseProtocol {
  return name && /^muses-/i.test(name) ? "athena" : "classic";
}

export type MuseConnectionState =
  | "disconnected"
  | "picking-device"
  | "device-picked"
  | "starting-stream"
  | "streaming";

export type ChannelGroup = "eeg" | "ppg" | "acc" | "gyro";

export const MOTION_AXIS_LABELS = ["X", "Y", "Z"] as const;

/** Classic (Muse 2 / Muse S Classic): 4 standard electrodes, +1 AUX if enabled. */
export const CLASSIC_EEG_CHANNEL_LABELS = ["TP9", "AF7", "AF8", "TP10", "AUX"] as const;

/** Athena (Muse S Athena): genuine 8-channel EEG — 4 standard + 4 real aux inputs. */
export const ATHENA_EEG_CHANNEL_LABELS = [
  "TP9",
  "AF7",
  "AF8",
  "TP10",
  "AUX_1",
  "AUX_2",
  "AUX_3",
  "AUX_4",
] as const;

export const CLASSIC_PPG_CHANNEL_LABELS = ["ambient", "infrared", "red"] as const;

/** Max optical channels muse-jsx's Athena parser can produce (preset-dependent: 4, 8, or 16). */
export const ATHENA_MAX_OPTICAL_CHANNELS = 16;

/** Nominal sample rates, used to interpolate per-sample timestamps within a batched reading. */
export const NOMINAL_RATE_HZ: Record<ChannelGroup, number> = {
  eeg: 256,
  acc: 52,
  gyro: 52,
  ppg: 64,
};
