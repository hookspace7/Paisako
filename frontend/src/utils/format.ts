const MINUS = "\u2212"

export function formatMoney(value: number, currency = "USD", { signed = false, digits = 2 } = {}) {
  const abs = new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(Math.abs(value))
  if (value < 0) return `${MINUS}${abs}`
  return signed && value > 0 ? `+${abs}` : abs
}

export function formatPct(value: number, { signed = true, digits = 2 } = {}) {
  const abs = `${Math.abs(value).toFixed(digits)}%`
  if (value < 0) return `${MINUS}${abs}`
  return signed && value > 0 ? `+${abs}` : abs
}

export function toneOf(value: number): "profit" | "loss" | "neutral" {
  if (value > 0) return "profit"
  if (value < 0) return "loss"
  return "neutral"
}
