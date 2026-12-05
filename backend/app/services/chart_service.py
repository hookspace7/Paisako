"""Chart image generation for Vision AI analysis."""
import base64
import io
from pathlib import Path
from typing import Optional

import pandas as pd

# Optional mplfinance for candlestick - fallback to plotly
try:
    import mplfinance as mpf
    HAS_MPF = True
except ImportError:
    HAS_MPF = False

try:
    import plotly.graph_objects as go
    from plotly.subplots import make_subplots
    HAS_PLOTLY = True
except ImportError:
    HAS_PLOTLY = False

CACHE_DIR = Path(__file__).resolve().parent.parent.parent / "cache" / "charts"


def _candles_to_dataframe(candles: list[dict]) -> pd.DataFrame:
    """Convert candle list to DataFrame with DatetimeIndex."""
    df = pd.DataFrame(candles)
    if df.empty:
        return df
    df["date"] = pd.to_datetime(df["date"])
    df = df.set_index("date")
    df = df[["open", "high", "low", "close", "volume"]]
    df.columns = ["Open", "High", "Low", "Close", "Volume"]
    return df.sort_index()


def generate_chart_image(candles: list[dict], symbol: str = "") -> Optional[bytes]:
    """Generate candlestick chart as PNG bytes. Uses mplfinance or plotly."""
    if not candles:
        return None
    df = _candles_to_dataframe(candles)
    if df.empty:
        return None
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    if HAS_MPF:
        buf = io.BytesIO()
        add_plot = []
        if len(df) >= 20 and "Close" in df.columns:
            sma20 = df["Close"].rolling(20).mean()
            add_plot.append(mpf.make_addplot(sma20, color="blue", width=0.7))
        if len(df) >= 50 and "Close" in df.columns:
            sma50 = df["Close"].rolling(50).mean()
            add_plot.append(mpf.make_addplot(sma50, color="orange", width=0.7))
        mpf.plot(df, type="candle", style="charles", addplot=add_plot if add_plot else None,
                 title=symbol or "Chart", savefig=dict(fname=buf, format="png", dpi=100))
        buf.seek(0)
        return buf.read()
    if HAS_PLOTLY:
        fig = go.Figure(data=[go.Candlestick(
            x=df.index,
            open=df["Open"],
            high=df["High"],
            low=df["Low"],
            close=df["Close"],
            name="OHLC",
        )])
        if len(df) >= 20:
            fig.add_trace(go.Scatter(x=df.index, y=df["Close"].rolling(20).mean(), name="SMA 20", line=dict(color="blue")))
        if len(df) >= 50:
            fig.add_trace(go.Scatter(x=df.index, y=df["Close"].rolling(50).mean(), name="SMA 50", line=dict(color="orange")))
        fig.update_layout(title=symbol or "Chart", xaxis_rangeslider_visible=False, template="plotly_white")
        buf = io.BytesIO()
        fig.write_image(buf, format="png", scale=2)
        buf.seek(0)
        return buf.read()
    return None


def chart_to_base64(candles: list[dict], symbol: str = "") -> Optional[str]:
    """Generate chart and return as base64 string for Vision API."""
    img_bytes = generate_chart_image(candles, symbol)
    if img_bytes:
        return base64.standard_b64encode(img_bytes).decode("utf-8")
    return None
