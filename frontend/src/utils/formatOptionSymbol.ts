/**
 * Parse NFO/BFO option symbols and format as readable text.
 * Formats: NIFTY24MAR2623400CE, BANKEX26MAR61700CE, NIFTY2632423400CE (YYMDD)
 */

const MONTHS: Record<string, number> = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6,
  JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
};

const UNDERLYING_LABELS: Record<string, string> = {
  NIFTY: "Nifty",
  BANKNIFTY: "Bank Nifty",
  BANKEX: "Bank Nifty",
  SENSEX: "Sensex",
  SENSEX50: "Sensex 50",
  FINNIFTY: "Fin Nifty",
  MIDCPNIFTY: "Midcap Nifty",
};

function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function monthName(m: number): string {
  const names = ["", "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"];
  return names[m] || "";
}

export interface ParsedOption {
  underlying: string;
  strike: number;
  type: "CE" | "PE";
  expiryDate: Date | null;
  formatted: string;
}

/**
 * Parse option symbol (with or without exchange prefix) and return readable format.
 * e.g. "NFO:NIFTY2632423400CE" -> "24th March Nifty 23400 CE"
 */
export function formatOptionSymbol(key: string): string {
  const parsed = parseOptionSymbol(key);
  return parsed?.formatted ?? key;
}

export function parseOptionSymbol(key: string): ParsedOption | null {
  const tradingsymbol = key.includes(":") ? key.split(":")[1] : key;
  if (!tradingsymbol || tradingsymbol.length < 6) return null;

  const cePeMatch = tradingsymbol.match(/(CE|PE)$/i);
  if (!cePeMatch) return null;
  const type = (cePeMatch[1].toUpperCase() === "CE" ? "CE" : "PE") as "CE" | "PE";

  const beforeType = tradingsymbol.slice(0, -2);
  const strikeMatch = beforeType.match(/(\d+)$/);
  if (!strikeMatch) return null;
  const strike = parseInt(strikeMatch[1], 10);
  const beforeStrike = beforeType.slice(0, -strikeMatch[1].length);

  // Find underlying (letters only at start)
  const underlyingMatch = beforeStrike.match(/^([A-Z]+)/i);
  if (!underlyingMatch) return null;
  const underlying = underlyingMatch[1].toUpperCase();
  const datePart = beforeStrike.slice(underlying.length);

  let expiryDate: Date | null = null;
  let dateLabel = "";

  // Format 1: DDMMMYY (e.g. 24MAR26)
  const ddmmmyy = datePart.match(/^(\d{2})(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)(\d{2})$/i);
  if (ddmmmyy) {
    const [, dd, mmm, yy] = ddmmmyy;
    const m = MONTHS[mmm.toUpperCase()];
    const y = 2000 + parseInt(yy, 10);
    const d = parseInt(dd, 10);
    if (m && d >= 1 && d <= 31) {
      expiryDate = new Date(y, m - 1, d);
      dateLabel = `${ordinal(d)} ${monthName(m)}`;
    }
  }

  // Format 2: YYMMM (e.g. 26MAR) - monthly, no specific day
  if (!dateLabel) {
    const yymmm = datePart.match(/^(\d{2})(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)$/i);
    if (yymmm) {
      const [, yy, mmm] = yymmm;
      const m = MONTHS[mmm.toUpperCase()];
      const y = 2000 + parseInt(yy, 10);
      if (m) {
        expiryDate = new Date(y, m - 1, 1);
        dateLabel = monthName(m);
      }
    }
  }

  // Format 3: YYMDD (e.g. 26324 = 24 March 2026) - 5 digits: YY M DD
  if (!dateLabel && datePart.length >= 5) {
    const yymdd = datePart.match(/^(\d{2})([1-9])(\d{2})$/);
    if (yymdd) {
      const [, yy, m, dd] = yymdd;
      const y = 2000 + parseInt(yy, 10);
      const month = parseInt(m, 10);
      const day = parseInt(dd, 10);
      if (month >= 1 && month <= 9 && day >= 1 && day <= 31) {
        expiryDate = new Date(y, month - 1, day);
        dateLabel = `${ordinal(day)} ${monthName(month)}`;
      }
    }
  }

  // Format 4: YYMMDD (e.g. 260324 = 24 March 2026) - 6 digits
  if (!dateLabel && datePart.length >= 6) {
    const yymmdd = datePart.match(/^(\d{2})(\d{2})(\d{2})$/);
    if (yymmdd) {
      const [, yy, mm, dd] = yymmdd;
      const y = 2000 + parseInt(yy, 10);
      const month = parseInt(mm, 10);
      const day = parseInt(dd, 10);
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        expiryDate = new Date(y, month - 1, day);
        dateLabel = `${ordinal(day)} ${monthName(month)}`;
      }
    }
  }

  const underlyingLabel = UNDERLYING_LABELS[underlying] ?? underlying;
  const formatted = dateLabel
    ? `${dateLabel} ${underlyingLabel} ${strike.toLocaleString("en-IN")} ${type}`
    : `${underlyingLabel} ${strike.toLocaleString("en-IN")} ${type}`;

  return { underlying, strike, type, expiryDate, formatted };
}

/** Check if a symbol key looks like an option (CE/PE) */
export function isOptionSymbol(key: string): boolean {
  const ts = key.includes(":") ? key.split(":")[1] : key;
  return /(CE|PE)$/i.test(ts ?? "");
}
