/** Display helpers shared by web and API (no arithmetic on floats for ledgers — API uses Decimal). */
export function formatMoney(value: number | string | null | undefined, currency = 'INR', compact = false): string {
  const n = Number(value ?? 0);
  return new Intl.NumberFormat('en-IN', {
    style: 'currency', currency, maximumFractionDigits: compact ? 1 : 2,
    notation: compact ? 'compact' : 'standard',
  }).format(Number.isFinite(n) ? n : 0);
}
export function humanize(value: string | null | undefined): string {
  if (!value) return '';
  return value.toLowerCase().split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}
