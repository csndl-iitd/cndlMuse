import { useEffect, useMemo, useRef, useState } from "react";
import type { MuseDeviceManager } from "../device/MuseDeviceManager";
import { MOTION_AXIS_LABELS } from "../device/types";
import { useSessionStore } from "../state/sessionStore";
import { useTriggerStore } from "../state/triggerStore";
import { AXIS_COLORS, colorForChannel } from "./palette";
import {
  TimeSeriesChart,
  type SeriesSpec,
  type TimeSeriesChartHandle,
  type TriggerMarker,
  type YRange,
} from "./TimeSeriesChart";

const SYNC_KEY = "cndlmuse-charts";
// Redrawing ~11 uPlot canvases is real, continuous CPU work. Capping well under 30fps leaves
// headroom for scroll compositing to happen without starving the main thread — on real Muse
// hardware, a long enough main-thread stall can trip Windows' BLE supervision timeout and
// drop the GATT connection outright, not just look janky.
const FRAME_INTERVAL_MS = 100; // ~10fps
const CHANNEL_LABEL_CHECK_INTERVAL_MS = 1000; // Athena's optical channel count is data-driven
const SCROLL_QUIET_MS = 200; // how long to hold off redrawing after the last scroll event
// Stable object identity matters here: TimeSeriesChart recreates its uPlot instance whenever
// this prop's reference changes, so a fresh `{min:-4,max:4}` literal on every render would
// destroy and rebuild the ACC/GYRO/PPG charts on every unrelated store update.
const ZSCORE_RANGE: YRange = { min: -4, max: 4 };

interface ChartGroupProps {
  device: MuseDeviceManager;
}

export function ChartGroup({ device }: ChartGroupProps) {
  const connectionState = useSessionStore((s) => s.connectionState);
  const visibleEegChannels = useSessionStore((s) => s.visibleEegChannels);
  const showAcc = useSessionStore((s) => s.showAcc);
  const showGyro = useSessionStore((s) => s.showGyro);
  const showPpg = useSessionStore((s) => s.showPpg);
  const timeWindowSec = useSessionStore((s) => s.timeWindowSec);
  const yScaleMode = useSessionStore((s) => s.yScaleMode);
  const manualYMin = useSessionStore((s) => s.manualYMin);
  const manualYMax = useSessionStore((s) => s.manualYMax);

  // eegChannelLabels/opticalChannelLabels/streamStartSec live on the device instance, not in
  // React state — Athena's optical channel count in particular is only known once real data
  // arrives, and streamStartSec is only set once streaming actually begins.
  const [eegLabels, setEegLabels] = useState<readonly string[]>(device.eegChannelLabels);
  const [opticalLabels, setOpticalLabels] = useState<string[]>(device.opticalChannelLabels);
  const [streamStartSec, setStreamStartSec] = useState<number | null>(device.streamStartSec);

  useEffect(() => {
    setEegLabels(device.eegChannelLabels);
    setOpticalLabels(device.opticalChannelLabels);
    setStreamStartSec(device.streamStartSec);
  }, [device, connectionState]);

  const eegRefs = useRef(new Map<number, TimeSeriesChartHandle | null>());
  const accRef = useRef<TimeSeriesChartHandle | null>(null);
  const gyroRef = useRef<TimeSeriesChartHandle | null>(null);
  const ppgRef = useRef<TimeSeriesChartHandle | null>(null);

  // The redraw loop is mounted once; it reads current settings through this ref rather than
  // being torn down and restarted on every toggle/slider change.
  const settingsRef = useRef({ timeWindowSec, yScaleMode, manualYMin, manualYMax, visibleEegChannels });
  settingsRef.current = { timeWindowSec, yScaleMode, manualYMin, manualYMax, visibleEegChannels };
  // Same reason: the loop closure below is created once and never re-runs, so reading
  // `opticalLabels` directly inside it would always see its *initial* value, making the
  // length check below permanently mismatch and rebuild the PPG chart every single check.
  const opticalLabelsLengthRef = useRef(opticalLabels.length);
  opticalLabelsLengthRef.current = opticalLabels.length;

  useEffect(() => {
    let rafId: number;
    let lastDrawMs = 0;
    let lastLabelCheckMs = 0;
    let lastScrollMs = 0;

    // Captured at window level so it fires for a scroll on any descendant (main's own
    // 'scroll' event doesn't bubble, but a capturing listener up top still sees it).
    const onScroll = () => {
      lastScrollMs = performance.now();
    };
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });

    const loop = (t: number) => {
      rafId = requestAnimationFrame(loop);
      if (t - lastDrawMs < FRAME_INTERVAL_MS) return;
      if (t - lastScrollMs < SCROLL_QUIET_MS) return; // let the scroll settle before doing chart work
      lastDrawMs = t;

      if (t - lastLabelCheckMs > CHANNEL_LABEL_CHECK_INTERVAL_MS) {
        lastLabelCheckMs = t;
        if (device.opticalChannelLabels.length !== opticalLabelsLengthRef.current) {
          setOpticalLabels(device.opticalChannelLabels);
        }
      }

      const { timeWindowSec, yScaleMode, manualYMin, manualYMax, visibleEegChannels } = settingsRef.current;
      const nowSec = Date.now() / 1000;
      const sinceSec = nowSec - timeWindowSec;

      let yRange: YRange | undefined;
      if (yScaleMode === "manual") {
        yRange = { min: manualYMin, max: manualYMax };
      } else {
        let min = Infinity;
        let max = -Infinity;
        visibleEegChannels.forEach((ch) => {
          const { values } = device.eegFiltered[ch].getWindow(sinceSec);
          for (let i = 0; i < values.length; i++) {
            if (values[i] < min) min = values[i];
            if (values[i] > max) max = values[i];
          }
        });
        if (Number.isFinite(min) && Number.isFinite(max) && min !== max) yRange = { min, max };
      }

      eegRefs.current.forEach((handle, ch) => {
        if (visibleEegChannels.has(ch)) handle?.update(nowSec, timeWindowSec, yRange);
      });
      accRef.current?.update(nowSec, timeWindowSec);
      gyroRef.current?.update(nowSec, timeWindowSec);
      ppgRef.current?.update(nowSec, timeWindowSec);
    };

    rafId = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", onScroll, { capture: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [device]);

  const accSeries: SeriesSpec[] = useMemo(
    () => MOTION_AXIS_LABELS.map((label, i) => ({ label, color: AXIS_COLORS[i], buffer: device.acc[i] })),
    [device],
  );
  const gyroSeries: SeriesSpec[] = useMemo(
    () => MOTION_AXIS_LABELS.map((label, i) => ({ label, color: AXIS_COLORS[i], buffer: device.gyro[i] })),
    [device],
  );
  const ppgSeries: SeriesSpec[] = useMemo(
    () => opticalLabels.map((label, i) => ({ label, color: colorForChannel(i), buffer: device.ppg[i] })),
    [device, opticalLabels],
  );
  // One single-item series array per EEG channel, memoized so toggling an unrelated control
  // (e.g. GYRO visibility) doesn't recreate every EEG chart's uPlot instance.
  const eegSeriesByChannel: SeriesSpec[][] = useMemo(
    () => eegLabels.map((label, ch) => [{ label, color: colorForChannel(ch), buffer: device.eegFiltered[ch] }]),
    [device, eegLabels],
  );
  const eegRefSetters = useMemo(
    () => eegLabels.map((_, ch) => (handle: TimeSeriesChartHandle | null) => eegRefs.current.set(ch, handle)),
    [eegLabels],
  );

  const triggers = useTriggerStore((s) => s.triggers);
  const triggerMarkers: TriggerMarker[] = useMemo(
    () => triggers.map((t) => ({ atSec: t.absTimeMs / 1000, label: t.label })),
    [triggers],
  );

  const startSec = streamStartSec ?? 0;

  return (
    <div className="chart-group">
      {eegLabels.map((label, ch) =>
        visibleEegChannels.has(ch) ? (
          <TimeSeriesChart
            key={label}
            ref={eegRefSetters[ch]}
            title={label}
            series={eegSeriesByChannel[ch]}
            syncKey={SYNC_KEY}
            streamStartSec={startSec}
            triggers={triggerMarkers}
          />
        ) : null,
      )}
      {showAcc && (
        <TimeSeriesChart
          ref={accRef}
          title="Accelerometer (z-scored)"
          series={accSeries}
          zScore
          fixedYRange={ZSCORE_RANGE}
          syncKey={SYNC_KEY}
          streamStartSec={startSec}
          triggers={triggerMarkers}
        />
      )}
      {showGyro && (
        <TimeSeriesChart
          ref={gyroRef}
          title="Gyroscope (z-scored)"
          series={gyroSeries}
          zScore
          fixedYRange={ZSCORE_RANGE}
          syncKey={SYNC_KEY}
          streamStartSec={startSec}
          triggers={triggerMarkers}
        />
      )}
      {showPpg && ppgSeries.length > 0 && (
        <TimeSeriesChart
          ref={ppgRef}
          title="PPG / Optical (z-scored)"
          series={ppgSeries}
          zScore
          fixedYRange={ZSCORE_RANGE}
          syncKey={SYNC_KEY}
          streamStartSec={startSec}
          triggers={triggerMarkers}
        />
      )}
    </div>
  );
}
