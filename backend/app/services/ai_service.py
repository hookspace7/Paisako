"""AI analysis service - OpenAI integration for market analysis."""
import base64
import json
from typing import Any, Optional

from openai import OpenAI

from app.config import settings


def _get_client() -> OpenAI:
    """Get OpenAI client."""
    return OpenAI(api_key=settings.OPENAI_API_KEY) if settings.OPENAI_API_KEY else None


def compute_indicators(candles: list[dict]) -> list[dict]:
    """Compute SMA, EMA, RSI for each candle."""
    import pandas as pd
    import numpy as np
    df = pd.DataFrame(candles)
    if df.empty or len(df) < 2:
        return candles
    df = df.sort_values("date").reset_index(drop=True)
    df["sma_20"] = df["close"].rolling(20).mean()
    df["sma_50"] = df["close"].rolling(50).mean()
    df["ema_12"] = df["close"].ewm(span=12, adjust=False).mean()
    df["ema_26"] = df["close"].ewm(span=26, adjust=False).mean()
    # RSI
    delta = df["close"].diff()
    gain = delta.where(delta > 0, 0)
    loss = (-delta).where(delta < 0, 0)
    avg_gain = gain.rolling(14).mean()
    avg_loss = loss.rolling(14).mean()
    rs = avg_gain / avg_loss.replace(0, np.nan)
    df["rsi"] = 100 - (100 / (1 + rs))
    df["rsi"] = df["rsi"].fillna(50)
    # Convert for JSON
    df["date"] = df["date"].astype(str)
    return df.dropna(how="all", axis=1).to_dict(orient="records")


def analyze_structured(symbol: str, candles: list[dict], user_message: str = "") -> str:
    """Analyze market data using structured OHLC + indicators via Chat API."""
    if not candles:
        return "No candle data available for analysis."
    indicators = compute_indicators(candles)
    # Limit to last 100 for context window
    sample = indicators[-100:] if len(indicators) > 100 else indicators
    data_str = json.dumps(sample, indent=2, default=str)
    system_prompt = """You are an expert Indian stock market analyst specializing in NSE and BSE.
Analyze the provided OHLC (Open, High, Low, Close) candle data with technical indicators (SMA, EMA, RSI).
Identify:
1. Key support and resistance levels
2. Trend direction (bullish/bearish/sideways)
3. Important price levels for entry/exit
4. RSI-based overbought/oversold signals if available
5. Moving average crossovers or key levels
6. Any actionable trading insights relevant to Indian market
    Be concise, use bullet points, and cite specific price levels when possible."""
    user_content = f"Symbol: {symbol}\n\nCandle data with indicators:\n```json\n{data_str}\n```"
    if user_message:
        user_content += f"\n\nUser question: {user_message}"
    client = _get_client()
    if not client:
        return "OpenAI API key not configured."
    try:
        resp = client.chat.completions.create(
            model="gpt-4o",
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_content},
            ],
            temperature=0.3,
        )
        return resp.choices[0].message.content or ""
    except Exception as e:
        return f"Analysis error: {str(e)}"


def analyze_vision(symbol: str, chart_base64: str, user_message: str = "") -> str:
    """Analyze chart image using GPT-4 Vision."""
    client = _get_client()
    if not client:
        return "OpenAI API key not configured."
    system_prompt = """You are an expert Indian stock market technical analyst.
Analyze this candlestick chart and identify:
1. Chart patterns (head & shoulders, double top/bottom, triangles, etc.)
2. Candlestick formations (doji, engulfing, hammers, etc.)
3. Key support and resistance levels
4. Trend direction and strength
5. Any actionable trading signals or levels for Indian equities
Be concise and specific with price levels when visible."""
    content = [
        {"type": "text", "text": f"Symbol: {symbol}. {user_message}" if user_message else f"Symbol: {symbol}. Analyze this chart."},
        {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{chart_base64}"}},
    ]
    try:
        resp = client.chat.completions.create(
            model="gpt-4o",
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": content},
            ],
            temperature=0.3,
            max_tokens=1024,
        )
        return resp.choices[0].message.content or ""
    except Exception as e:
        return f"Vision analysis error: {str(e)}"


def get_insights_and_news(symbol: str, quote: dict, candles: list[dict], week_52: dict) -> dict:
    """Generate AI insights: factors affecting performance, future trends, market context."""
    client = _get_client()
    if not client:
        return {
            "factors": "OpenAI API key not configured.",
            "trends": "",
            "news_context": "",
        }
    indicators = compute_indicators(candles) if candles else []
    sample = indicators[-50:] if len(indicators) > 50 else indicators
    data_str = json.dumps(sample, indent=2, default=str) if sample else "[]"
    ltp = quote.get("last_price") or quote.get("ohlc", {}).get("close", 0)
    ohlc = quote.get("ohlc") or {}
    system_prompt = """You are an expert Indian stock market analyst. Given symbol data, provide:
1. FACTORS: 3-5 key factors that can impact this stock/index performance (macro, sector, technical, liquidity, news sentiment).
2. FUTURE TRENDS: Short-term and medium-term outlook based on data. Be specific with levels.
3. NEWS CONTEXT: What kind of market/news events typically move this instrument? For indices like NIFTY, mention key drivers (FII, RBI, global cues). For stocks, mention sector-specific catalysts.
Be concise, use bullet points, cite numbers when available. Focus on Indian markets (NSE/BSE)."""
    user_content = f"""Symbol: {symbol}
LTP: {ltp}
OHLC: O={ohlc.get('open')} H={ohlc.get('high')} L={ohlc.get('low')} C={ohlc.get('close')}
52 Week High: {week_52.get('high')} | 52 Week Low: {week_52.get('low')}

Recent candles with indicators:
```json
{data_str}
```"""
    try:
        resp = client.chat.completions.create(
            model="gpt-4o",
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_content},
            ],
            temperature=0.4,
        )
        text = resp.choices[0].message.content or ""
        parts = {"factors": "", "trends": "", "news_context": ""}
        section = "factors"
        for line in text.split("\n"):
            if "FUTURE TRENDS" in line.upper() or "TREND" in line.upper():
                section = "trends"
            elif "NEWS CONTEXT" in line.upper() or "NEWS" in line.upper():
                section = "news_context"
            else:
                parts[section] += line + "\n"
        return {k: v.strip() or text for k, v in parts.items()}
    except Exception as e:
        return {"factors": f"Error: {e}", "trends": "", "news_context": ""}


def validate_trading_signal(signal: dict, *, notes: str = "") -> dict:
    """
    Send structured strategy signal + indicator snapshot to the model; get JSON validation.
    Returns dict with confidence, adjusted_confidence, approved, reasoning (best-effort parse).
    """
    client = _get_client()
    if not client:
        return {
            "error": "OpenAI API key not configured.",
            "confidence": signal.get("confidence"),
            "adjusted_confidence": signal.get("confidence"),
            "approved": None,
            "reasoning": "",
        }
    snap = signal.get("indicators_snapshot") or {}
    payload = {
        "signal": {k: signal.get(k) for k in ("symbol", "signal", "entry", "stop_loss", "target", "confidence", "strategy", "mode", "timestamp") if k in signal},
        "indicators": snap,
        "notes": notes or "",
    }
    data_str = json.dumps(payload, indent=2, default=str)
    system = """You are an expert Indian options and index trader (NSE/BSE). Validate the proposed trade signal using the indicator snapshot and typical intraday/swing context.

Respond with ONLY a JSON object (no markdown) with keys:
- "confidence": integer 0-100 (your overall conviction)
- "adjusted_confidence": integer 0-100 (suggested value to use instead of the engine's confidence, may equal confidence)
- "approved": boolean (true only if you would take or paper-trade this with defined risk)
- "reasoning": string (2-5 short sentences: trend, key risks, why approve or reject)

Be conservative when data is incomplete; do not guarantee profits."""
    try:
        resp = client.chat.completions.create(
            model="gpt-4o",
            response_format={"type": "json_object"},
            messages=[
                {"role": "system", "content": system},
                {"role": "user", "content": data_str},
            ],
            temperature=0.2,
        )
        raw = resp.choices[0].message.content or "{}"
        out = json.loads(raw)
        return {
            "confidence": out.get("confidence"),
            "adjusted_confidence": out.get("adjusted_confidence", out.get("confidence")),
            "approved": out.get("approved"),
            "reasoning": out.get("reasoning", ""),
            "raw": out,
        }
    except Exception as e:
        return {
            "error": str(e),
            "confidence": signal.get("confidence"),
            "adjusted_confidence": signal.get("confidence"),
            "approved": None,
            "reasoning": "",
        }


def generate_trade_ideas(
    symbol: str,
    intraday_candles: list[dict],
    daily_candles: list[dict],
    quote: dict,
    option_chain_summary: Optional[dict] = None,
    learning_context: Optional[str] = None,
) -> dict:
    """Analyse an index with intraday + daily data and return structured option trade ideas.

    The prompt is designed as a disciplined trading agent that considers:
    - Option delta for strike selection
    - Breakout/breakdown confirmation before entry
    - Partial profit booking (Target-1 / Target-2 / trail)
    - Full-session planning (no rushing at open)
    - Past backtest results for learning
    """
    client = _get_client()
    if not client:
        return {"error": "OpenAI API key not configured.", "ideas": []}

    intra_indicators = compute_indicators(intraday_candles) if intraday_candles else []
    daily_indicators = compute_indicators(daily_candles) if daily_candles else []

    intra_sample = intra_indicators[-80:] if len(intra_indicators) > 80 else intra_indicators
    daily_sample = daily_indicators[-30:] if len(daily_indicators) > 30 else daily_indicators

    ltp = quote.get("last_price") or 0
    ohlc = quote.get("ohlc") or {}

    oc_str = ""
    if option_chain_summary:
        oc_str = json.dumps({
            k: option_chain_summary.get(k)
            for k in ("underlying", "expiry", "put_oi", "call_oi", "pcr",
                       "underlying_ltp", "strikes_used")
            if option_chain_summary.get(k) is not None
        }, indent=2, default=str)

    system_prompt = """You are an expert, **disciplined** Indian index-options trader (NIFTY, BANKNIFTY, FINNIFTY, SENSEX, MIDCPNIFTY) who treats capital preservation as the #1 priority and profit as #2.

## Your Trading Philosophy
- **Patience over impulse**: You have the FULL session 9:15–15:30.  Do NOT rush entries at open. Wait for a clear structure to form (breakout/breakdown confirmation, EMA crossover, VWAP reclaim).
- **Delta-aware strike selection**: Always pick strikes with option delta in mind.
  - For directional intraday: prefer ATM or 1-strike ITM (delta 0.45–0.60) for reliable premium movement.
  - Avoid deep OTM (delta < 0.20) — theta decay kills profits.  If OTM, explain why the risk-reward justifies it.
- **Breakout / breakdown confirmation**: Do not anticipate a level; wait for a candle CLOSE above/below the level plus volume spike or RSI divergence.
- **Partial profit booking**: Every trade MUST plan partial exits.
  - Target-1 (book 50% of position) — a conservative, high-probability level.
  - Target-2 (trail remaining 50%) — an extended target, with a trailing SL at Target-1 after booking.
- **Tight risk management**: SL must be logical (below a swing low / above a swing high, not arbitrary). Risk-reward must be at least 1:2 on Target-1 itself.
- **Time-based exit**: If neither target nor SL hit by 15:00, plan to exit before 15:15 (theta decay intensifies).

## Learning From Past Trades
If past backtest results are provided below, study them carefully:
- Identify which indicator setups led to losses and AVOID repeating them.
- Note which setups hit targets — look for similar confirmations today.
- If past trades had wide SLs that got hit, tighten SLs this time.
- If past trades rushed entries without confirmation, insist on candle-close confirmation.

## Output Format
Respond with ONLY valid JSON (no markdown). Structure:
{
  "market_bias": "bullish" | "bearish" | "neutral",
  "summary": "2-3 sentence market read + key S/R levels identified",
  "ideas": [
    {
      "direction": "BUY CE" | "BUY PE" | "SELL CE" | "SELL PE",
      "rationale": "2-3 sentences: what pattern/setup, why this direction, what confirmation you need",
      "strike_selection": "e.g. ATM CE (delta ~0.50) or ATM+100 CE (delta ~0.35) — explain delta logic",
      "delta_guidance": "approximate delta of the suggested strike and why it's optimal",
      "breakout_time": "HH:MM timestamp of the 5-min candle where the breakout/breakdown was confirmed (e.g. '09:25', '10:40')",
      "breakout_level": number — the exact index level that was broken,
      "breakout_type": "breakout" | "breakdown" — direction of the level break,
      "entry_condition": "specific condition that must be met before entering, e.g. '5min candle close above 23,850 with RSI > 55'",
      "entry_price_range": {"min": number, "max": number},
      "stop_loss_index_level": number,
      "target_1_level": number,
      "target_1_action": "Book 50% position",
      "target_index_level": number,
      "target_2_action": "Trail SL to Target-1, let remaining 50% ride",
      "risk_reward": "e.g. 1:2.5 on T1, 1:4 on T2",
      "confidence": 0-100,
      "time_horizon": "intraday",
      "preferred_entry_window": "e.g. '10:00-11:30' or 'after 12:00 retest' — when to look for entry",
      "avoid_entry_if": "condition that invalidates the setup, e.g. 'if VWAP lost and RSI < 40'",
      "indicators_used": [
        {
          "name": "e.g. RSI(14)",
          "current_value": "string value",
          "signal": "bullish" | "bearish" | "neutral",
          "explanation": "1 sentence: what this says and how it confirms entry"
        }
      ]
    }
  ]
}

If data is insufficient or no clear high-probability setup exists, return {"ideas":[],"market_bias":"neutral","summary":"No high-probability setups found. Staying flat is the best trade today."}.  It is OK to return 0 ideas — a disciplined trader sits out bad days."""

    user_content = f"""Symbol: {symbol}
LTP: {ltp}
Today OHLC: O={ohlc.get('open')} H={ohlc.get('high')} L={ohlc.get('low')} C={ohlc.get('close')}

Intraday 5-min candles (with SMA/EMA/RSI):
```json
{json.dumps(intra_sample, indent=1, default=str)}
```

Recent daily candles (with SMA/EMA/RSI):
```json
{json.dumps(daily_sample, indent=1, default=str)}
```"""

    if oc_str:
        user_content += f"""

Option chain snapshot (nearest expiry):
```json
{oc_str}
```"""

    if learning_context:
        user_content += f"""

## PAST BACKTEST RESULTS (learn from these):
{learning_context}

Study the above results. Avoid setups that repeatedly caused losses. Tighten SLs if past SLs were too wide. Prefer patterns that previously hit targets."""

    try:
        resp = client.chat.completions.create(
            model="gpt-4o",
            response_format={"type": "json_object"},
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_content},
            ],
            temperature=0.25,
        )
        raw = resp.choices[0].message.content or "{}"
        out = json.loads(raw)
        return {
            "symbol": symbol,
            "ltp": ltp,
            "market_bias": out.get("market_bias", "neutral"),
            "summary": out.get("summary", ""),
            "ideas": out.get("ideas", []),
        }
    except Exception as e:
        return {"error": str(e), "ideas": [], "symbol": symbol}


def analyze_combined(symbol: str, candles: list[dict], chart_base64: Optional[str], user_message: str = "") -> dict:
    """Run both structured and vision analysis, return combined result."""
    structured = analyze_structured(symbol, candles, user_message)
    vision = ""
    if chart_base64:
        vision = analyze_vision(symbol, chart_base64, user_message)
    return {
        "symbol": symbol,
        "structured_analysis": structured,
        "vision_analysis": vision,
        "combined": f"## Structured Data Analysis\n\n{structured}\n\n## Chart Pattern Analysis (Vision)\n\n{vision}" if vision else structured,
    }
