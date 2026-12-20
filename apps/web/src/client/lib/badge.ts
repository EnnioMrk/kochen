/** Short text for a count badge: cap large values so the pill never grows. */
export function badgeText(count: number): string {
  const value = Math.max(0, Math.floor(count));
  return value > 9 ? "9+" : String(value);
}
