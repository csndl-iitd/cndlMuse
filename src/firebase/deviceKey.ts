/** RTDB keys can't contain `. # $ [ ] /` — device names (BLE-advertised) shouldn't ever include
 *  these, but sanitize defensively rather than let a stray character break every write. */
export function deviceKeyFor(deviceName: string): string {
  return deviceName.replace(/[.#$[\]/]/g, "_");
}
