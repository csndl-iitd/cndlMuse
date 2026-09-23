/** Thin wrapper around a WebSocket client connection; each text message becomes one trigger label. */
export class WebSocketTriggerSource {
  private socket: WebSocket | null = null;

  get isConnected(): boolean {
    return this.socket?.readyState === WebSocket.OPEN;
  }

  connect(
    url: string,
    onMessage: (data: string) => void,
    onOpen?: () => void,
    onClose?: () => void,
    onError?: () => void,
  ): void {
    const socket = new WebSocket(url);
    socket.addEventListener("open", () => onOpen?.());
    socket.addEventListener("message", (event) => {
      if (typeof event.data === "string" && event.data.length > 0) onMessage(event.data);
    });
    socket.addEventListener("close", () => {
      if (this.socket === socket) this.socket = null;
      onClose?.();
    });
    socket.addEventListener("error", () => onError?.());
    this.socket = socket;
  }

  disconnect(): void {
    this.socket?.close();
    this.socket = null;
  }
}
