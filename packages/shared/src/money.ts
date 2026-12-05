/**
 * Money is always handled as integer *minor units* (e.g. cents) to avoid
 * floating point drift. Rates/ratios are expressed in basis points (1 bp = 0.01%).
 */
export const CURRENCIES = {
  USD: { decimals: 2 },
  CDF: { decimals: 2 },
  EUR: { decimals: 2 },
  XAF: { decimals: 0 },
} as const;
export type CurrencyCode = keyof typeof CURRENCIES;
export const CURRENCY_CODES = Object.keys(CURRENCIES) as CurrencyCode[];

export function assertMinor(n: number, label = 'amount'): number {
  if (!Number.isSafeInteger(n)) throw new RangeError(`${label} must be a safe integer in minor units, got ${n}`);
  return n;
}

/** Banker's rounding (round half to even) - the default for financial reports. */
export function roundHalfEven(x: number): number {
  const floor = Math.floor(x);
  const diff = x - floor;
  const eps = 1e-9;
  if (diff > 0.5 + eps) return floor + 1;
  if (diff < 0.5 - eps) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}

/** Parse a decimal string ("1234.56") into minor units without float math. */
export function toMinor(amount: string | number, currency: CurrencyCode): number {
  const decimals = CURRENCIES[currency].decimals;
  const s = typeof amount === 'number' ? amount.toFixed(decimals) : amount.trim();
  const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) throw new RangeError(`Invalid amount "${amount}"`);
  const [, sign, int = '0', frac = ''] = m;
  if (frac.length > decimals) throw new RangeError(`Too many decimals for ${currency}: "${amount}"`);
  const minor = Number(int + frac.padEnd(decimals, '0'));
  return assertMinor(sign ? -minor : minor);
}

export function fromMinor(minor: number, currency: CurrencyCode): string {
  const decimals = CURRENCIES[currency].decimals;
  const neg = minor < 0;
  const digits = Math.abs(minor).toString().padStart(decimals + 1, '0');
  const int = decimals ? digits.slice(0, -decimals) : digits;
  const frac = decimals ? '.' + digits.slice(-decimals) : '';
  return (neg ? '-' : '') + int + frac;
}

export function formatMinor(minor: number, currency: CurrencyCode, locale = 'en-US'): string {
  const decimals = CURRENCIES[currency].decimals;
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(minor / 10 ** decimals);
}

/** Apply a basis-point rate to a minor amount, rounding half-even. */
export function applyBps(minor: number, bps: number): number {
  return roundHalfEven((minor * bps) / 10_000);
}

/**
 * Split an amount by ratios using the largest-remainder method so that the
 * parts always sum exactly to the total.
 */
export function allocate(total: number, ratios: number[]): number[] {
  assertMinor(total, 'total');
  const sum = ratios.reduce((a, b) => a + b, 0);
  if (sum <= 0) throw new RangeError('ratios must sum to a positive number');
  const raw = ratios.map((r) => (total * r) / sum);
  const parts = raw.map((x) => Math.trunc(x));
  let remainder = total - parts.reduce((a, b) => a + b, 0);
  const order = raw
    .map((x, i) => ({ i, frac: Math.abs(x - Math.trunc(x)) }))
    .sort((a, b) => b.frac - a.frac);
  const step = remainder >= 0 ? 1 : -1;
  for (let k = 0; remainder !== 0; k = (k + 1) % order.length) {
    const idx = order[k]!.i;
    parts[idx] = parts[idx]! + step;
    remainder -= step;
  }
  return parts;
}

export function sumMinor(values: number[]): number {
  return values.reduce((a, b) => a + b, 0);
}
