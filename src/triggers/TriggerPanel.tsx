import { useEffect, useRef, useState } from "react";
import type { MuseDeviceManager } from "../device/MuseDeviceManager";
import { useTriggerStore } from "../state/triggerStore";
import { serialName } from "../study/serialCodes";
import { studyLink } from "../study/studyLink";
import { relTimeNow } from "./relTimeNow";
import { SerialTriggerSource } from "./SerialTriggerSource";
import type { TriggerBus } from "./TriggerBus";
import { WebSocketTriggerSource } from "./WebSocketTriggerSource";

interface TriggerPanelProps {
  device: MuseDeviceManager;
  bus: TriggerBus;
}

function formatRelTime(relTimeSec: number | null): string {
  return relTimeSec != null ? `${relTimeSec.toFixed(1)}s` : "—";
}

export function TriggerPanel({ device, bus }: TriggerPanelProps) {
  const triggers = useTriggerStore((s) => s.triggers);
  const addTrigger = useTriggerStore((s) => s.addTrigger);
  const clearTriggers = useTriggerStore((s) => s.clearTriggers);

  const serialBaudRate = useTriggerStore((s) => s.serialBaudRate);
  const serialConnected = useTriggerStore((s) => s.serialConnected);
  const serialError = useTriggerStore((s) => s.serialError);
  const setSerialBaudRate = useTriggerStore((s) => s.setSerialBaudRate);
  const setSerialConnected = useTriggerStore((s) => s.setSerialConnected);
  const setSerialError = useTriggerStore((s) => s.setSerialError);

  const websocketUrl = useTriggerStore((s) => s.websocketUrl);
  const websocketConnected = useTriggerStore((s) => s.websocketConnected);
  const websocketError = useTriggerStore((s) => s.websocketError);
  const setWebsocketUrl = useTriggerStore((s) => s.setWebsocketUrl);
  const setWebsocketConnected = useTriggerStore((s) => s.setWebsocketConnected);
  const setWebsocketError = useTriggerStore((s) => s.setWebsocketError);

  const [serial] = useState(() => new SerialTriggerSource());
  const [socket] = useState(() => new WebSocketTriggerSource());

  // Single place every trigger source's emit() flows through into the shared store — chart
  // markers and this log both read from that store, so nothing has to remember to wire in
  // a new source separately.
  useEffect(() => {
    return bus.onTrigger((event) => addTrigger(event));
  }, [bus, addTrigger]);

  useEffect(() => {
    return () => {
      serial.disconnect();
      socket.disconnect();
    };
  }, [serial, socket]);

  const connectSerial = async () => {
    setSerialError(null);
    try {
      await serial.connect(
        serialBaudRate,
        // Each byte on the wire is one trigger: its raw value, read as an unsigned integer.
        (value) => {
          // Signed in to the study, a known byte is also named, as serial|<type>|<byte>.
          const name = studyLink.status.state === "connected" ? serialName(value) : undefined;
          bus.emit(name ? `serial|${name}|${value}` : String(value), "serial", relTimeNow(device));
        },
        () => {
          setSerialConnected(false);
          setSerialError("Serial port disconnected.");
        },
      );
      setSerialConnected(true);
    } catch (err) {
      setSerialError(err instanceof Error ? err.message : String(err));
    }
  };

  const disconnectSerial = async () => {
    await serial.disconnect();
    setSerialConnected(false);
  };

  const connectWebsocket = () => {
    setWebsocketError(null);
    const url = websocketUrl.trim();
    if (!url) {
      setWebsocketError("Enter a websocket URL.");
      return;
    }
    // A URL with no ws://wss:// scheme (e.g. a literal "undefined?room=..." left over from an
    // unset config value upstream, pasted as-is) doesn't throw — WebSocket silently resolves it
    // against this page's own origin and just hangs in "connecting", indistinguishable from
    // being slow. Catching it here up front turns that into an immediate, clear error instead.
    if (!/^wss?:\/\//i.test(url)) {
      setWebsocketError('URL must start with "ws://" or "wss://".');
      return;
    }
    try {
      socket.connect(
        url,
        (data) => bus.emit(data, "websocket", relTimeNow(device)),
        () => setWebsocketConnected(true),
        () => setWebsocketConnected(false),
        () => setWebsocketError("Websocket connection error."),
      );
    } catch (err) {
      // The WebSocket constructor can still throw synchronously on other malformed URLs (bad
      // characters, etc.) — without this, that exception was uncaught and the UI silently
      // showed nothing at all instead of a usable error.
      setWebsocketError(err instanceof Error ? err.message : String(err));
    }
  };

  const disconnectWebsocket = () => {
    socket.disconnect();
    setWebsocketConnected(false);
  };

  const serialSupported = SerialTriggerSource.isSupported;

  return (
    <section className="panel">
      <h2>Triggers</h2>

      <fieldset>
        <legend>Serial (raw byte = unsigned int trigger code)</legend>
        {!serialSupported && <p className="hint">WebSerial isn&apos;t supported in this browser.</p>}
        {serialError && <p className="error">{serialError}</p>}
        {!serialConnected ? (
          <div className="button-row">
            <label className="toggle" style={{ borderRadius: "6px" }}>
              Baud
              <input
                type="number"
                value={serialBaudRate}
                onChange={(e) => setSerialBaudRate(Number(e.target.value))}
                style={{ width: "5rem", marginLeft: "0.35rem" }}
              />
            </label>
            <button onClick={connectSerial} disabled={!serialSupported}>
              Connect serial
            </button>
          </div>
        ) : (
          <div className="button-row">
            <span className="hint">Connected at {serialBaudRate} baud</span>
            <button onClick={disconnectSerial}>Disconnect</button>
          </div>
        )}
      </fieldset>

      <fieldset>
        <legend>Websocket</legend>
        {websocketError && <p className="error">{websocketError}</p>}
        {!websocketConnected ? (
          <div className="button-row">
            <input
              type="text"
              placeholder="ws://host:port"
              value={websocketUrl}
              onChange={(e) => setWebsocketUrl(e.target.value)}
              style={{ flex: 1, minWidth: 0 }}
            />
            <button onClick={connectWebsocket}>Connect</button>
          </div>
        ) : (
          <div className="button-row">
            <span className="hint">Connected to {websocketUrl}</span>
            <button onClick={disconnectWebsocket}>Disconnect</button>
          </div>
        )}
      </fieldset>

      <fieldset>
        <legend>
          Log ({triggers.length}){" "}
          {triggers.length > 0 && (
            <button onClick={clearTriggers} style={{ marginLeft: "0.5rem" }}>
              Clear
            </button>
          )}
        </legend>
        <TriggerLog triggers={triggers} />
      </fieldset>
    </section>
  );
}

function TriggerLog({ triggers }: { triggers: { id: string; label: string; source: string; relTimeSec: number | null }[] }) {
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listRef.current?.scrollTo({ top: 0 });
  }, [triggers.length]);

  if (triggers.length === 0) {
    return <p className="hint">No triggers yet.</p>;
  }

  return (
    <div ref={listRef} className="trigger-log">
      {[...triggers].reverse().map((t) => (
        <div key={t.id} className="trigger-log-row">
          <span className="trigger-log-time">{formatRelTime(t.relTimeSec)}</span>
          <span className="trigger-log-label">{t.label}</span>
          <span className="trigger-log-source">{t.source}</span>
        </div>
      ))}
    </div>
  );
}
