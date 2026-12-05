/// <reference types="vite/client" />

interface Window {
  TradingView?: {
    widget: new (options: Record<string, unknown>) => { remove?: () => void };
    version?: () => string;
  };
}
