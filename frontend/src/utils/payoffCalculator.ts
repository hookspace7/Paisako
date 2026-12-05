/**
 * Options pay-off calculator — pure math, no API calls.
 * Computes P&L curves, break-even points, max profit/loss for multi-leg strategies.
 */

export interface OptionLeg {
  id: string;
  type: "CE" | "PE";
  action: "BUY" | "SELL";
  strike: number;
  premium: number;
  quantity: number; // number of lots
  lotSize: number;
  tradingsymbol?: string;
  exchange?: string;
  expiry?: string;
}

export interface PayoffPoint {
  price: number;
  pnl: number;
}

export interface StrategyStats {
  maxProfit: number | null; // null = unlimited
  maxLoss: number | null; // null = unlimited (negative value when finite)
  breakEvenPoints: number[];
  netPremium: number; // positive = debit, negative = credit
  totalLots: number;
}

export interface PreBuiltStrategy {
  id: string;
  name: string;
  category: "bullish" | "bearish" | "neutral";
  description: string;
  legs: Array<{
    type: "CE" | "PE";
    action: "BUY" | "SELL";
    strikeOffset: number; // in strike intervals from ATM (0 = ATM, +1 = 1 interval OTM, etc.)
    quantity: number;
  }>;
}

function legPayoffAtPrice(leg: OptionLeg, underlyingPrice: number): number {
  const dir = leg.action === "BUY" ? 1 : -1;
  let intrinsic: number;
  if (leg.type === "CE") {
    intrinsic = Math.max(0, underlyingPrice - leg.strike);
  } else {
    intrinsic = Math.max(0, leg.strike - underlyingPrice);
  }
  return (intrinsic - leg.premium) * dir * leg.quantity * leg.lotSize;
}

export function computePayoff(legs: OptionLeg[], priceRange: number[]): PayoffPoint[] {
  return priceRange.map((price) => ({
    price,
    pnl: legs.reduce((sum, leg) => sum + legPayoffAtPrice(leg, price), 0),
  }));
}

export function generatePriceRange(spot: number, pctRange = 10, steps = 200): number[] {
  const low = spot * (1 - pctRange / 100);
  const high = spot * (1 + pctRange / 100);
  const step = (high - low) / steps;
  return Array.from({ length: steps + 1 }, (_, i) => Math.round(low + i * step));
}

export function computeStats(legs: OptionLeg[], priceRange: number[]): StrategyStats {
  const points = computePayoff(legs, priceRange);
  if (points.length === 0) {
    return { maxProfit: 0, maxLoss: 0, breakEvenPoints: [], netPremium: 0, totalLots: 0 };
  }

  const pnls = points.map((p) => p.pnl);
  const rawMax = Math.max(...pnls);
  const rawMin = Math.min(...pnls);

  const edgePnlLow = pnls[0];
  const edgePnlHigh = pnls[pnls.length - 1];
  const edgeTrending = Math.abs(edgePnlHigh - edgePnlLow) > Math.abs(rawMax - rawMin) * 0.5;

  // If the P&L at the extremes is still rising/falling, it's likely unlimited
  const maxProfit = edgeTrending && (edgePnlHigh === rawMax || edgePnlLow === rawMax) ? null : rawMax;
  const maxLoss = edgeTrending && (edgePnlHigh === rawMin || edgePnlLow === rawMin) ? null : rawMin;

  // Break-even: where P&L crosses zero
  const breakEvenPoints: number[] = [];
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    if ((prev.pnl <= 0 && curr.pnl >= 0) || (prev.pnl >= 0 && curr.pnl <= 0)) {
      // Linear interpolation
      const ratio = Math.abs(prev.pnl) / (Math.abs(prev.pnl) + Math.abs(curr.pnl));
      const be = prev.price + ratio * (curr.price - prev.price);
      breakEvenPoints.push(Math.round(be * 100) / 100);
    }
  }

  const netPremium = legs.reduce((sum, leg) => {
    const dir = leg.action === "BUY" ? 1 : -1;
    return sum + leg.premium * dir * leg.quantity * leg.lotSize;
  }, 0);

  const totalLots = legs.reduce((sum, leg) => sum + leg.quantity, 0);

  return { maxProfit, maxLoss, breakEvenPoints, netPremium, totalLots };
}

// Strike interval defaults (matches fno_rules.py)
export const STRIKE_INTERVALS: Record<string, number> = {
  NIFTY: 50,
  BANKNIFTY: 100,
  FINNIFTY: 50,
  MIDCPNIFTY: 25,
  SENSEX: 100,
  BANKEX: 100,
};

export const LOT_SIZES: Record<string, number> = {
  NIFTY: 25,
  BANKNIFTY: 15,
  FINNIFTY: 25,
  MIDCPNIFTY: 50,
  SENSEX: 10,
  BANKEX: 15,
};

export function atmStrike(spot: number, underlying: string): number {
  const interval = STRIKE_INTERVALS[underlying] ?? 50;
  return Math.round(spot / interval) * interval;
}

export const PREBUILT_STRATEGIES: PreBuiltStrategy[] = [
  {
    id: "buy-call",
    name: "Buy Call",
    category: "bullish",
    description: "Profit from upside with limited downside risk",
    legs: [{ type: "CE", action: "BUY", strikeOffset: 0, quantity: 1 }],
  },
  {
    id: "sell-put",
    name: "Sell Put",
    category: "bullish",
    description: "Collect premium expecting price to stay above strike",
    legs: [{ type: "PE", action: "SELL", strikeOffset: 0, quantity: 1 }],
  },
  {
    id: "bull-call-spread",
    name: "Bull Call Spread",
    category: "bullish",
    description: "Limited risk bullish bet — buy ATM call, sell OTM call",
    legs: [
      { type: "CE", action: "BUY", strikeOffset: 0, quantity: 1 },
      { type: "CE", action: "SELL", strikeOffset: 2, quantity: 1 },
    ],
  },
  {
    id: "bull-put-spread",
    name: "Bull Put Spread",
    category: "bullish",
    description: "Credit spread — sell ATM put, buy OTM put for protection",
    legs: [
      { type: "PE", action: "SELL", strikeOffset: 0, quantity: 1 },
      { type: "PE", action: "BUY", strikeOffset: -2, quantity: 1 },
    ],
  },
  {
    id: "bear-put-spread",
    name: "Bear Put Spread",
    category: "bearish",
    description: "Limited risk bearish bet — buy ATM put, sell OTM put",
    legs: [
      { type: "PE", action: "BUY", strikeOffset: 0, quantity: 1 },
      { type: "PE", action: "SELL", strikeOffset: -2, quantity: 1 },
    ],
  },
  {
    id: "bear-call-spread",
    name: "Bear Call Spread",
    category: "bearish",
    description: "Credit spread — sell ATM call, buy OTM call for protection",
    legs: [
      { type: "CE", action: "SELL", strikeOffset: 0, quantity: 1 },
      { type: "CE", action: "BUY", strikeOffset: 2, quantity: 1 },
    ],
  },
  {
    id: "long-straddle",
    name: "Long Straddle",
    category: "neutral",
    description: "Profit from big move in either direction",
    legs: [
      { type: "CE", action: "BUY", strikeOffset: 0, quantity: 1 },
      { type: "PE", action: "BUY", strikeOffset: 0, quantity: 1 },
    ],
  },
  {
    id: "long-strangle",
    name: "Long Strangle",
    category: "neutral",
    description: "Cheaper than straddle — buy OTM call + OTM put",
    legs: [
      { type: "CE", action: "BUY", strikeOffset: 2, quantity: 1 },
      { type: "PE", action: "BUY", strikeOffset: -2, quantity: 1 },
    ],
  },
  {
    id: "iron-condor",
    name: "Iron Condor",
    category: "neutral",
    description: "Profit from low volatility — sell narrow, buy wide",
    legs: [
      { type: "PE", action: "BUY", strikeOffset: -4, quantity: 1 },
      { type: "PE", action: "SELL", strikeOffset: -2, quantity: 1 },
      { type: "CE", action: "SELL", strikeOffset: 2, quantity: 1 },
      { type: "CE", action: "BUY", strikeOffset: 4, quantity: 1 },
    ],
  },
  {
    id: "call-ratio-back-spread",
    name: "Call Ratio Back Spread",
    category: "bullish",
    description: "Sell 1 ATM call, buy 2 OTM calls — unlimited upside",
    legs: [
      { type: "CE", action: "SELL", strikeOffset: 0, quantity: 1 },
      { type: "CE", action: "BUY", strikeOffset: 2, quantity: 2 },
    ],
  },
  {
    id: "short-straddle",
    name: "Short Straddle",
    category: "neutral",
    description: "Sell ATM call + put — profit from low volatility",
    legs: [
      { type: "CE", action: "SELL", strikeOffset: 0, quantity: 1 },
      { type: "PE", action: "SELL", strikeOffset: 0, quantity: 1 },
    ],
  },
];
