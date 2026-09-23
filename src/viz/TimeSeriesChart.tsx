import uPlot from "uplot";
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import type { RingBuffer } from "../buffers/RingBuffer";

export interface SeriesSpec {
  label: string;
  color: string;
  buffer: RingBuffer;
}

export interface YRange {
  min: number;
  max: number;
}

export interface TriggerMarker {
  /** Epoch seconds — same coordinate space as the chart's x data. */
  atSec: number;
  label: string;
}

export interface TimeSeriesChartHandle {
  /** Called once per redraw tick by the owning ChartGroup. */
  update: (nowSec: number, windowSec: number, yRange?: YRange) => void;
}

interface TimeSeriesChartProps {
  title: string;
  series: SeriesSpec[];
  /** Z-score each series independently within the visible window before plotting. */
  zScore?: boolean;
  height?: number;
  /** uPlot cursor-sync group key shared across all charts that should pan/zoom together. */
  syncKey: string;
  /** Fixed y-axis range set once at chart creation (used for z-scored panels). */
  fixedYRange?: YRange;
  /** Epoch seconds when streaming started — x-axis shows elapsed time from this, not wall clock. */
  streamStartSec: number;
  /** Vertical marker lines drawn at each trigger's timestamp, synced across all charts. */
  triggers?: TriggerMarker[];
}

/** Fixed decimals + explicit sign so the legend's value column never changes width as data
 * streams in — a fluctuating width makes the whole legend row visibly jitter side to side. */
function formatLegendValue(_u: uPlot, v: number | null | undefined): string {
  if (v == null || Number.isNaN(v)) return "--";
  return `${v >= 0 ? "+" : ""}${v.toFixed(2)}`;
}

function cssVar(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

function zScore(values: Float32Array): Float32Array {
  const n = values.length;
  if (n === 0) return values;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += values[i];
  const mean = sum / n;
  let variance = 0;
  for (let i = 0; i < n; i++) variance += (values[i] - mean) ** 2;
  const std = Math.sqrt(variance / n) || 1;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = (values[i] - mean) / std;
  return out;
}

export const TimeSeriesChart = forwardRef<TimeSeriesChartHandle, TimeSeriesChartProps>(
  function TimeSeriesChart(
    { title, series, zScore: applyZScore, height = 130, syncKey, fixedYRange, streamStartSec, triggers },
    ref,
  ) {
    const containerRef = useRef<HTMLDivElement>(null);
    const plotRef = useRef<uPlot | null>(null);
    // The x data is epoch seconds (to line up with muse-jsx's Date.now()-based timestamps);
    // show elapsed time since streaming started rather than a raw epoch value. A ref (rather
    // than rebuilding the axes option) so a streamStartSec update doesn't recreate the chart.
    const streamStartSecRef = useRef(streamStartSec);
    useEffect(() => {
      streamStartSecRef.current = streamStartSec;
    }, [streamStartSec]);
    // Same reasoning: triggers arrive continuously, so reading them through a ref (rather than
    // a hooks.draw dependency) means new ones just show up on the next regular redraw instead
    // of tearing down and rebuilding the chart every time one comes in.
    const triggersRef = useRef<TriggerMarker[]>(triggers ?? []);
    useEffect(() => {
      triggersRef.current = triggers ?? [];
    }, [triggers]);

    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      // uPlot draws axis/grid on canvas (not CSS-stylable), so pull the current theme's colors
      // in explicitly — otherwise dark mode gets illegible near-black tick labels on a dark card.
      const axisStroke = cssVar("--text-muted", "#62697a");
      const gridStroke = cssVar("--border", "#dfe2e8");
      const triggerStroke = cssVar("--accent", "#2563eb");

      const drawTriggers = (u: uPlot) => {
        const marks = triggersRef.current;
        if (marks.length === 0) return;
        const { ctx } = u;
        const { left, top, width, height: plotHeight } = u.bbox;
        ctx.save();
        ctx.strokeStyle = triggerStroke;
        ctx.fillStyle = triggerStroke;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.font = "10px " + cssVar("--font-mono", "monospace");
        ctx.textBaseline = "top";
        for (const mark of marks) {
          const px = Math.round(u.valToPos(mark.atSec, "x", true));
          if (px < left || px > left + width) continue;
          ctx.beginPath();
          ctx.moveTo(px + 0.5, top);
          ctx.lineTo(px + 0.5, top + plotHeight);
          ctx.stroke();
          ctx.fillText(mark.label, px + 3, top + 2);
        }
        ctx.restore();
      };

      const opts: uPlot.Options = {
        width: container.clientWidth || 600,
        height,
        title,
        cursor: { sync: { key: syncKey } },
        legend: { show: series.length > 1 },
        scales: {
          x: { time: false },
          ...(fixedYRange ? { y: { range: [fixedYRange.min, fixedYRange.max] as [number, number] } } : {}),
        },
        axes: [
          {
            stroke: axisStroke,
            grid: { stroke: gridStroke, width: 1 },
            ticks: { stroke: gridStroke, width: 1 },
            values: (_u, ticks) => ticks.map((t) => `${(t - streamStartSecRef.current).toFixed(1)}s`),
          },
          {
            stroke: axisStroke,
            grid: { stroke: gridStroke, width: 1 },
            ticks: { stroke: gridStroke, width: 1 },
          },
        ],
        series: [
          {
            // The legend's "Value" column for the x pseudo-series — without this it shows
            // the raw epoch-seconds x data instead of elapsed time, same problem as the axis.
            value: (_u, v: number | null | undefined) =>
              v == null ? "--" : `${(v - streamStartSecRef.current).toFixed(1)}s`,
          },
          ...series.map((s) => ({
            label: s.label,
            stroke: s.color,
            width: 1.5,
            points: { show: false },
            value: formatLegendValue,
          })),
        ],
        hooks: { draw: [drawTriggers] },
      };

      const initialData = [new Float64Array(0), ...series.map(() => new Float32Array(0))] as unknown as uPlot.AlignedData;
      const plot = new uPlot(opts, initialData, container);
      plotRef.current = plot;

      const onResize = () => plot.setSize({ width: container.clientWidth, height });
      window.addEventListener("resize", onResize);

      return () => {
        window.removeEventListener("resize", onResize);
        plot.destroy();
        plotRef.current = null;
      };
      // Chart is recreated (not patched) if the series set itself changes, e.g. a channel toggle.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [series, title, syncKey, height, fixedYRange, applyZScore]);

    useImperativeHandle(
      ref,
      () => ({
        update(nowSec, windowSec, yRange) {
          const plot = plotRef.current;
          if (!plot) return;
          const sinceSec = nowSec - windowSec;
          const windows = series.map((s) => s.buffer.getWindow(sinceSec));
          const xs = windows[0]?.times ?? new Float64Array(0);
          const ys = windows.map((w) => (applyZScore ? zScore(w.values) : w.values));
          plot.setData([xs, ...ys] as unknown as uPlot.AlignedData);
          if (yRange) plot.setScale("y", { min: yRange.min, max: yRange.max });
        },
      }),
      [series, applyZScore],
    );

    return <div className="chart-card" ref={containerRef} />;
  },
);
