import { useEffect, useMemo, useRef, useState } from "react";
import { getHistorical, getQuote, type Candle } from "../api/market";
import LightweightChart, { type ChartInterval, type IndicatorConfig, type PriceLineConfig, type PriceLineDragPayload } from "./LightweightChart";

type Resolution = "1" | "5" | "15" | "60" | "1D";
type TvBar = { time: number; open: number; high: number; low: number; close: number; volume?: number };
type SubscribeHandler = (bar: TvBar) => void;

const TV_LIBRARY_SCRIPT = "/charting_library/charting_library.standalone.js";

const intervalToResolution: Record<ChartInterval, Resolution> = {
  minute: "1",
  "3minute": "1",
  "5minute": "5",
  "15minute": "15",
  "30minute": "15",
  "60minute": "60",
  day: "1D",
};

const resolutionToInterval: Record<string, ChartInterval> = {
  "1": "minute",
  "5": "5minute",
  "15": "15minute",
  "60": "60minute",
  "1D": "day",
  D: "day",
};

function candleToBar(candle: Candle): TvBar {
  return {
    time: new Date(candle.date).getTime(),
    open: Number(candle.open),
    high: Number(candle.high),
    low: Number(candle.low),
    close: Number(candle.close),
    volume: Number(candle.volume || 0),
  };
}

function resolutionMs(resolution: string) {
  if (resolution === "1D" || resolution === "D") return 24 * 60 * 60 * 1000;
  return Number(resolution || 1) * 60 * 1000;
}

function getSymbolName(symbolInfo: { ticker?: string; name?: string } | string) {
  return typeof symbolInfo === "string" ? symbolInfo : symbolInfo.ticker || symbolInfo.name || "";
}

function createDeltaDatafeed(lastBarsRef: React.MutableRefObject<Map<string, TvBar>>) {
  const subscriptions = new Map<string, number>();

  return {
    onReady(callback: (config: Record<string, unknown>) => void) {
      window.setTimeout(
        () =>
          callback({
            exchanges: [{ value: "DELTA", name: "Delta Exchange", desc: "Delta Exchange" }],
            symbols_types: [{ name: "crypto", value: "crypto" }],
            supported_resolutions: ["1", "5", "15", "60", "1D"],
            supports_marks: false,
            supports_timescale_marks: false,
            supports_time: true,
            supports_search: false,
          }),
        0,
      );
    },
    searchSymbols(_userInput: string, _exchange: string, _symbolType: string, onResultReadyCallback: (items: unknown[]) => void) {
      onResultReadyCallback([]);
    },
    resolveSymbol(
      symbolName: string,
      onSymbolResolvedCallback: (symbolInfo: Record<string, unknown>) => void,
      onResolveErrorCallback: (reason: string) => void,
    ) {
      if (!symbolName) {
        onResolveErrorCallback("Symbol is required");
        return;
      }
      window.setTimeout(
        () =>
          onSymbolResolvedCallback({
            name: symbolName,
            ticker: symbolName,
            description: symbolName.replace("DELTA:", ""),
            type: "crypto",
            session: "24x7",
            timezone: "Etc/UTC",
            exchange: "DELTA",
            listed_exchange: "DELTA",
            minmov: 1,
            pricescale: 100,
            has_intraday: true,
            has_daily: true,
            has_weekly_and_monthly: false,
            supported_resolutions: ["1", "5", "15", "60", "1D"],
            volume_precision: 2,
            data_status: "streaming",
          }),
        0,
      );
    },
    async getBars(
      symbolInfo: { ticker?: string; name?: string },
      resolution: string,
      periodParams: { from: number; to: number; firstDataRequest?: boolean },
      onHistoryCallback: (bars: TvBar[], meta: { noData?: boolean }) => void,
      onErrorCallback: (reason: string) => void,
    ) {
      const symbol = getSymbolName(symbolInfo);
      const interval = resolutionToInterval[resolution] || "5minute";
      const requestedDays = Math.max(1, Math.ceil((periodParams.to - periodParams.from) / 86400));
      const days = interval === "day" ? Math.max(requestedDays, 180) : Math.max(requestedDays, 14);
      try {
        const candles = await getHistorical(symbol, interval, days);
        const bars = candles
          .map(candleToBar)
          .filter((bar) => bar.time >= periodParams.from * 1000 && bar.time <= periodParams.to * 1000)
          .sort((a, b) => a.time - b.time);
        if (bars.length && periodParams.firstDataRequest) {
          lastBarsRef.current.set(symbol, bars[bars.length - 1]);
        }
        onHistoryCallback(bars, { noData: bars.length === 0 });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unable to load Delta chart history";
        onErrorCallback(message);
      }
    },
    subscribeBars(
      symbolInfo: { ticker?: string; name?: string },
      resolution: string,
      onRealtimeCallback: SubscribeHandler,
      subscriberUID: string,
    ) {
      const symbol = getSymbolName(symbolInfo);
      const timer = window.setInterval(async () => {
        try {
          const quote = await getQuote(symbol);
          const ltp = Number(quote.last_price || 0);
          if (!ltp) return;
          const span = resolutionMs(resolution);
          const time = Math.floor(Date.now() / span) * span;
          const previous = lastBarsRef.current.get(symbol);
          const base = previous && previous.time === time ? previous : { time, open: ltp, high: ltp, low: ltp, close: ltp, volume: 0 };
          const next = {
            ...base,
            high: Math.max(base.high, ltp),
            low: Math.min(base.low, ltp),
            close: ltp,
          };
          lastBarsRef.current.set(symbol, next);
          onRealtimeCallback(next);
        } catch {
          // TradingView retries through the next polling tick.
        }
      }, 2000);
      subscriptions.set(subscriberUID, timer);
    },
    unsubscribeBars(subscriberUID: string) {
      const timer = subscriptions.get(subscriberUID);
      if (timer) window.clearInterval(timer);
      subscriptions.delete(subscriberUID);
    },
    getServerTime(callback: (time: number) => void) {
      callback(Math.floor(Date.now() / 1000));
    },
  };
}

function loadTradingViewScript() {
  if (window.TradingView?.widget) return Promise.resolve(true);
  const existing = document.querySelector<HTMLScriptElement>(`script[src="${TV_LIBRARY_SCRIPT}"]`);
  if (existing) {
    return new Promise<boolean>((resolve) => {
      existing.addEventListener("load", () => resolve(true), { once: true });
      existing.addEventListener("error", () => resolve(false), { once: true });
    });
  }
  return new Promise<boolean>((resolve) => {
    const script = document.createElement("script");
    script.src = TV_LIBRARY_SCRIPT;
    script.async = true;
    script.onload = () => resolve(Boolean(window.TradingView?.widget));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export interface AdvancedTradingViewChartProps {
  symbol: string;
  interval: ChartInterval;
  candles: Candle[];
  height: number;
  indicators: IndicatorConfig[];
  priceLines: PriceLineConfig[];
  liveLtp: number | null;
  onChartPriceSelect: (price: number) => void;
  onPriceLineDragEnd: (payload: PriceLineDragPayload) => void;
  theme?: "light" | "dark";
}

export default function AdvancedTradingViewChart({
  symbol,
  interval,
  candles,
  height,
  indicators,
  priceLines,
  liveLtp,
  onChartPriceSelect,
  onPriceLineDragEnd,
  theme = "light",
}: AdvancedTradingViewChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetRef = useRef<{ remove?: () => void } | null>(null);
  const lastBarsRef = useRef<Map<string, TvBar>>(new Map());
  const [hasAdvancedLibrary, setHasAdvancedLibrary] = useState(Boolean(window.TradingView?.widget));
  const [attemptedLoad, setAttemptedLoad] = useState(false);
  const datafeed = useMemo(() => createDeltaDatafeed(lastBarsRef), []);

  useEffect(() => {
    let cancelled = false;
    loadTradingViewScript().then((loaded) => {
      if (!cancelled) {
        setHasAdvancedLibrary(loaded);
        setAttemptedLoad(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!hasAdvancedLibrary || !containerRef.current || !window.TradingView?.widget) return;
    widgetRef.current?.remove?.();
    containerRef.current.innerHTML = "";
    const widget = new window.TradingView.widget({
      autosize: true,
      container: containerRef.current,
      datafeed,
      debug: false,
      disabled_features: ["header_symbol_search", "symbol_search_hot_key"],
      enabled_features: ["study_templates"],
      fullscreen: false,
      interval: intervalToResolution[interval],
      library_path: "/charting_library/",
      locale: "en",
      symbol,
      theme,
      timezone: "Etc/UTC",
      custom_css_url: "",
      studies_overrides: {},
      overrides: {
        "paneProperties.background": theme === "dark" ? "#111318" : "#ffffff",
        "paneProperties.vertGridProperties.color": theme === "dark" ? "#262b36" : "#eef2f7",
        "paneProperties.horzGridProperties.color": theme === "dark" ? "#262b36" : "#eef2f7",
        "mainSeriesProperties.candleStyle.upColor": "#16a34a",
        "mainSeriesProperties.candleStyle.downColor": "#dc2626",
        "mainSeriesProperties.candleStyle.borderUpColor": "#16a34a",
        "mainSeriesProperties.candleStyle.borderDownColor": "#dc2626",
        "mainSeriesProperties.candleStyle.wickUpColor": "#16a34a",
        "mainSeriesProperties.candleStyle.wickDownColor": "#dc2626",
      },
    });
    widgetRef.current = widget;
    return () => {
      widget.remove?.();
      widgetRef.current = null;
    };
  }, [datafeed, hasAdvancedLibrary, interval, symbol, theme]);

  if (!hasAdvancedLibrary) {
    return (
      <div className="space-y-3">
        {attemptedLoad ? (
          <div className={theme === "dark" ? "rounded border border-[#4a3420] bg-[#241b13] p-3 text-sm text-orange-200" : "rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800"}>
            Advanced Charts is ready to use once the private TradingView files are copied to
            <span className="font-mono"> frontend/public/charting_library/</span>. Showing the open-source TradingView chart until then.
          </div>
        ) : null}
        <LightweightChart
          chartType="candlestick"
          days={interval === "day" ? 90 : 7}
          externalData={candles}
          height={height}
          indicators={indicators}
          interval={interval}
          liveLtp={liveLtp}
          onChartPriceSelect={onChartPriceSelect}
          onPriceLineDragEnd={onPriceLineDragEnd}
          priceLines={priceLines}
          symbol={symbol}
          theme={theme}
        />
      </div>
    );
  }

  return <div ref={containerRef} className="overflow-hidden rounded-lg" style={{ height, minHeight: height }} />;
}
