"use client";

import { useEffect, useRef, useState } from "react";
import { CandlestickSeries, ColorType, CrosshairMode, HistogramSeries, LineSeries, LineType, createChart, createSeriesMarkers, type IChartApi, type ISeriesApi, type SeriesMarker, type Time, type UTCTimestamp } from "lightweight-charts";
import { candles } from "@/lib/odds-math";

/* The Trade chart on TradingView Lightweight Charts (v5, Apache-2.0; the attribution logo stays on,
   as the licence asks). Candles with volume in the bottom 30%, a crosshair readout of
   open/high/low/close/volume, and the season's Sunday results as markers on their bars. With
   only a few trades in view, one-trade candles look broken, so it draws a step line of the price
   with a marker on every trade instead, as Uniswap and Hyperliquid do for thin markets. */

/** A point on this pet's price: after any trade in the market (others' trades move it too). `own`
    marks trades in this pet's shares, which carry the volume and the buy/sell arrows. */
export type ChartTrade = { at: number; p: number; v: number; buy: boolean; own: boolean };
export type ChartEvent = { at: number; text: string; good: boolean };
type Readout = { o: number; h: number; l: number; c: number; v: number; t: number } | { p: number; t: number } | null;

const UP = "#2ebd85", DN = "#f6465d";
const sec = (ms: number) => Math.floor(ms / 1000) as UTCTimestamp;

export function TvChart({ trades, startPrice, now, bucketMs, events, palette }: { trades: ChartTrade[]; startPrice: number; now: number; bucketMs: number; events: ChartEvent[]; palette: { up: string; dn: string } }) {
  const box = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const [read, setRead] = useState<Readout>(null);
  const from = Math.max(trades[0]?.at ?? now - bucketMs * 24, now - bucketMs * 60);
  const inView = trades.filter((t) => t.own && t.at >= from).length;
  const sparse = inView < 8; // fewer trades than this: a step line reads better than candles
  const up = palette.up || UP, dn = palette.dn || DN;

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "#ffffff" }, textColor: "#707a8a", fontFamily: "'DM Mono', ui-monospace, monospace", fontSize: 11, attributionLogo: true },
      grid: { vertLines: { color: "#f3f4f6" }, horzLines: { color: "#f3f4f6" } },
      rightPriceScale: { borderColor: "#eaecef", scaleMargins: { top: 0.1, bottom: 0.1 } },
      timeScale: { borderColor: "#eaecef", timeVisible: true, secondsVisible: false, rightOffset: 2 },
      crosshair: { mode: CrosshairMode.Normal },
      localization: { priceFormatter: (p: number) => (p < -0.0005 || p > 1.0005 ? "" : p.toFixed(3)) }, // nothing is priced outside 0–1
    });
    chartRef.current = chart;
    // prices live between 0 and 1: let the scale move, never past those bounds
    const clamp = (orig: () => { priceRange: { minValue: number; maxValue: number } } | null) => {
      const r = orig();
      return r ? { priceRange: { minValue: Math.max(0, r.priceRange.minValue), maxValue: Math.min(1, r.priceRange.maxValue) } } : null;
    };
    const fmt = { type: "price" as const, precision: 3, minMove: 0.001 };
    let main: ISeriesApi<"Candlestick"> | ISeriesApi<"Line">;
    const history: Array<{ at: number; p: number; v: number }> = [{ at: Math.min(from, trades[0]?.at ?? from) - 1, p: startPrice, v: 0 }, ...trades.map((t) => ({ at: t.at, p: t.p, v: t.v }))];
    if (sparse) {
      const line = chart.addSeries(LineSeries, { color: "#1e2329", lineWidth: 2, lineType: LineType.WithSteps, priceFormat: fmt, autoscaleInfoProvider: clamp, lastValueVisible: true, priceLineVisible: true, priceLineColor: up });
      const pts = new Map<number, number>();
      pts.set(sec(from), trades.filter((t) => t.at < from).at(-1)?.p ?? startPrice);
      for (const t of trades) if (t.at >= from) pts.set(sec(t.at), t.p);
      pts.set(sec(now), trades.at(-1)?.p ?? startPrice);
      line.setData([...pts.entries()].sort((a, b) => a[0] - b[0]).map(([time, value]) => ({ time: time as UTCTimestamp, value })));
      main = line;
    } else {
      const cs = candles(history, bucketMs, Math.floor(from / bucketMs) * bucketMs, now + 1);
      const series = chart.addSeries(CandlestickSeries, { upColor: up, downColor: dn, borderUpColor: up, borderDownColor: dn, wickUpColor: up, wickDownColor: dn, priceFormat: fmt, autoscaleInfoProvider: clamp });
      series.setData(cs.map((c) => ({ time: sec(c.t), open: c.o, high: c.h, low: c.l, close: c.c })));
      // volume in its own short pane under the price, so the price axis never runs below 0
      const vol = chart.addSeries(HistogramSeries, { priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false }, 1);
      chart.panes()[1]?.setHeight(70);
      vol.setData(cs.map((c) => ({ time: sec(c.t), value: c.v, color: c.c >= c.o ? `${up}66` : `${dn}66` })));
      // the moving averages the header names: MA(3) gold, MA(7) violet, on closes
      for (const [per, color] of [[3, "#f0b90b"], [7, "#c46cf0"]] as const) {
        const ma = chart.addSeries(LineSeries, { color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, priceFormat: fmt });
        ma.setData(cs.map((c, i) => { const w = cs.slice(Math.max(0, i - per + 1), i + 1); return { time: sec(c.t), value: w.reduce((a, x) => a + x.c, 0) / w.length }; }));
      }
      main = series;
    }
    const bucket = (ms: number) => (sparse ? sec(ms) : sec(Math.floor(ms / bucketMs) * bucketMs));
    const markers: SeriesMarker<Time>[] = [
      ...events.filter((e) => e.at >= from && e.at <= now).map((e) => ({ time: bucket(e.at), position: "aboveBar" as const, shape: "circle" as const, color: e.good ? up : dn, text: e.text })),
      ...(sparse ? trades.filter((t) => t.own && t.at >= from).map((t) => ({ time: sec(t.at), position: t.buy ? ("belowBar" as const) : ("aboveBar" as const), shape: t.buy ? ("arrowUp" as const) : ("arrowDown" as const), color: t.buy ? up : dn, size: 0.6 })) : []),
    ].sort((a, b) => (a.time as number) - (b.time as number));
    createSeriesMarkers(main, markers);
    chart.timeScale().fitContent();
    chart.subscribeCrosshairMove((param) => {
      const d = param.seriesData.get(main) as { open?: number; high?: number; low?: number; close?: number; value?: number } | undefined;
      if (!d || param.time === undefined) { setRead(null); return; }
      const t = (param.time as number) * 1000;
      if (d.open !== undefined) {
        const v = history.filter((h) => h.at >= t && h.at < t + bucketMs).reduce((a, h) => a + h.v, 0);
        setRead({ o: d.open, h: d.high ?? 0, l: d.low ?? 0, c: d.close ?? 0, v, t });
      } else setRead({ p: d.value ?? 0, t });
    });
    return () => { chart.remove(); chartRef.current = null; };
  }, [trades, startPrice, now, bucketMs, events, sparse, from, up, dn]);

  const last = trades.at(-1)?.p ?? startPrice;
  return (
    <div className="kt-tv">
      <div className="kt-tv__legend" aria-live="off">
        {read === null ? <span>{sparse ? "Price (step) · arrows mark trades" : "Candles · volume below"} · last <b>{last.toFixed(3)}</b></span>
          : "o" in read ? <span>{new Date(read.t).toISOString().slice(5, 16).replace("T", " ")} UTC · O <b>{read.o.toFixed(3)}</b> H <b>{read.h.toFixed(3)}</b> L <b>{read.l.toFixed(3)}</b> C <b className={read.c >= read.o ? "is-up" : "is-dn"}>{read.c.toFixed(3)}</b> Vol <b>{read.v.toFixed(2)}</b></span>
          : <span>{new Date(read.t).toISOString().slice(5, 16).replace("T", " ")} UTC · <b>{read.p.toFixed(3)}</b></span>}
      </div>
      <div ref={box} className="kt-tv__chart" role="img" aria-label={`Price chart. Last price ${last.toFixed(3)}.`} />
    </div>
  );
}
