/**
 * Reads raw bytes from a Web Serial port — each byte on the wire is one trigger event, its
 * value read directly as an unsigned integer (0-255). This is the standard single-byte
 * TTL/parallel-port-style trigger box convention (e.g. StimTracker, Arduino trigger boxes),
 * not newline-delimited text. Requires a user gesture per port (browser security), so
 * `connect()` must be called directly from a click handler, not automatically.
 */
export class SerialTriggerSource {
  private port: SerialPort | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private keepReading = false;

  static get isSupported(): boolean {
    return typeof navigator !== "undefined" && "serial" in navigator;
  }

  get isConnected(): boolean {
    return this.port != null;
  }

  async connect(baudRate: number, onValue: (value: number) => void, onDisconnect?: () => void): Promise<void> {
    if (!SerialTriggerSource.isSupported) {
      throw new Error("WebSerial isn't supported in this browser (use Chrome or Edge).");
    }
    const port = await navigator.serial.requestPort();
    await port.open({ baudRate });
    this.port = port;
    this.keepReading = true;
    this.readLoop(onValue, onDisconnect); // not awaited — runs until disconnect() or the port drops
  }

  async disconnect(): Promise<void> {
    this.keepReading = false;
    try {
      await this.reader?.cancel();
    } catch {
      // already closed/cancelled
    }
    this.reader = null;
    try {
      await this.port?.close();
    } catch {
      // already closed
    }
    this.port = null;
  }

  private async readLoop(onValue: (value: number) => void, onDisconnect?: () => void): Promise<void> {
    const port = this.port;
    if (!port?.readable) return;

    const reader = port.readable.getReader();
    this.reader = reader;

    let unexpected = false;
    try {
      while (this.keepReading) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value) continue;
        for (const byte of value) onValue(byte);
      }
    } catch {
      unexpected = true;
    } finally {
      reader.releaseLock();
      // If the loop ended while keepReading was still true, the port dropped on its own
      // (cable unplugged, device reset) rather than via an explicit disconnect() call —
      // reflect that in isConnected and let the caller know.
      if (this.keepReading) {
        unexpected = true;
        this.keepReading = false;
      }
      if (unexpected) {
        this.port = null;
        this.reader = null;
        onDisconnect?.();
      }
    }
  }
}
