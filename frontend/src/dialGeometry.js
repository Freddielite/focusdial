// Shared geometry for the 24-hour dials (day dial, evening review, weekly
// card): minutes of the day, midnight at the top, clockwise.
export const DAY_MIN = 1440;

export function point(minute, r, c) {
  const a = (minute / DAY_MIN) * 2 * Math.PI - Math.PI / 2;
  return [c + r * Math.cos(a), c + r * Math.sin(a)];
}

export function arcPath(from, to, r, c) {
  const end = Math.min(to, from + DAY_MIN - 0.5);
  const [x1, y1] = point(from, r, c);
  const [x2, y2] = point(end, r, c);
  return `M${x1.toFixed(2)} ${y1.toFixed(2)} A${r} ${r} 0 ${end - from > DAY_MIN / 2 ? 1 : 0} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

/** Wall-clock minute of `ms` within the local day of `day` (clamped), so a
 *  daylight-saving day still lines up with the hour labels. */
export function minuteOfDay(ms, day) {
  const start = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  if (ms <= start) return 0;
  const d = new Date(ms);
  if (d.getDate() !== day.getDate() || d.getMonth() !== day.getMonth()) return DAY_MIN;
  return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
}
