/** Shared by the local Start button (RecordingPanel) and remote-start commands
 *  (LiveSessionReporter) so both build identical filenames for the same session. */
export function buildFileName(subjectId: string, sessionId: string): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const safe = (s: string) => s.trim().replace(/[^a-zA-Z0-9_-]+/g, "_") || "unknown";
  return `${safe(subjectId)}_${safe(sessionId)}_${stamp}.xdf`;
}
