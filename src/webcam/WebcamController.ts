type Unsubscribe = () => void;

/**
 * Owns the getUserMedia() video stream for the toggleable preview. Deliberately video-only
 * (no audio) — nothing in the spec asked for audio, and requesting it would raise consent
 * questions this app has no UI for. Enabling/disabling is independent of recording; whether
 * the resulting MediaStream also gets captured to disk is RecordingController's concern.
 */
export class WebcamController {
  private stream: MediaStream | null = null;
  private enabledListeners = new Set<(enabled: boolean) => void>();
  private errorListeners = new Set<(message: string) => void>();

  get mediaStream(): MediaStream | null {
    return this.stream;
  }

  get isEnabled(): boolean {
    return this.stream != null;
  }

  async enable(): Promise<void> {
    if (this.stream) return;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      for (const fn of this.errorListeners) fn(message);
      throw err;
    }
    // If the user revokes the permission or unplugs the camera mid-session, every track
    // fires 'ended' — treat that the same as an explicit disable so the UI doesn't show a
    // preview toggle stuck "on" over a dead stream.
    for (const track of this.stream.getVideoTracks()) {
      track.addEventListener("ended", () => this.disable());
    }
    for (const fn of this.enabledListeners) fn(true);
  }

  disable(): void {
    if (!this.stream) return;
    for (const track of this.stream.getTracks()) track.stop();
    this.stream = null;
    for (const fn of this.enabledListeners) fn(false);
  }

  onEnabledChange(fn: (enabled: boolean) => void): Unsubscribe {
    this.enabledListeners.add(fn);
    return () => this.enabledListeners.delete(fn);
  }

  onError(fn: (message: string) => void): Unsubscribe {
    this.errorListeners.add(fn);
    return () => this.errorListeners.delete(fn);
  }
}
