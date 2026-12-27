/**
 * The right local time. The Echo's Android is from 2020, and time zone rules have changed since: British Columbia
 * stopped changing its clocks in 2026, so by itself the Echo is an hour slow all winter. The hub knows better, and
 * what it said last is remembered for when it can't be reached.
 */
const KEY = "benny.utcOffset";
let offset: number | null = null;
try { const kept = localStorage.getItem(KEY); if (kept !== null && Number.isFinite(Number(kept))) offset = Number(kept); } catch { /* no storage */ }

export function setOffset(minutes: number | undefined) {
  if (minutes === undefined || !Number.isFinite(minutes)) return;
  offset = minutes;
  try { localStorage.setItem(KEY, String(minutes)); } catch { /* no storage */ }
}

/** A Date whose getHours(), getDay() and so on are right. Only for showing: its getTime() may be shifted. */
export function localTime(now: number) {
  const d = new Date(now);
  return offset === null ? d : new Date(now + (offset + d.getTimezoneOffset()) * 60_000);
}
