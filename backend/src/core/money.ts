/** Integer-paise arithmetic to keep JS-side money math exact. */
export const toPaise = (v: number | string | null | undefined) => Math.round(Number(v ?? 0) * 100);
export const fromPaise = (p: number) => p / 100;
export const round2 = (v: number) => fromPaise(toPaise(v));
export const round3 = (v: number) => Math.round(Number(v) * 1000) / 1000;
export const sum2 = (values: Array<number | string | null | undefined>) => fromPaise(values.reduce<number>((s, v) => s + toPaise(v), 0));
export const pctOf = (amount: number, pct: number) => round2((Number(amount) * Number(pct)) / 100);
/** Safe percentage: returns null when the base is zero. */
export const ratioPct = (num: number, den: number) => (Number(den) === 0 ? null : Math.round((Number(num) / Number(den)) * 10000) / 100);
