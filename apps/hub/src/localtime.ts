/**
 * Local time by the time zone rules of the operating system. Bun carries its own, and on Linux they lag:
 * in December 2026 they still had British Columbia changing its clocks, which it had stopped doing.
 */
const HOUR = 3_600_000;
const known = new Map<string, number>();

/** Minutes east of UTC. */
export const utcOffset = (timezone: string, at = new Date()): number => {
  const hour = Math.floor(at.getTime() / HOUR), key = `${timezone} ${hour}`, before = known.get(key);
  if (before !== undefined) return before;
  const seconds = String(Math.floor(at.getTime() / 1000));
  const offset = fromSystem(timezone, process.platform === "linux" ? ["-d", `@${seconds}`] : ["-r", seconds]) ?? fromBun(timezone, at);
  if (known.size > 200) known.clear();
  known.set(key, offset);
  return offset;
};

const fromSystem = (timezone: string, when: string[]): number | null => {
  try {
    const { stdout, success } = Bun.spawnSync(["date", ...when, "+%z"], { env: { TZ: timezone, PATH: process.env["PATH"] ?? "/usr/bin:/bin" }, stderr: "ignore" });
    const [, sign, hours, minutes] = /^([+-])(\d\d)(\d\d)\s*$/.exec(stdout.toString()) ?? [];
    return success && sign !== undefined ? (sign === "-" ? -1 : 1) * (Number(hours) * 60 + Number(minutes)) || 0 : null;
  } catch {
    return null;
  }
};
const fromBun = (timezone: string, at: Date): number => {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: timezone, timeZoneName: "longOffset" }).formatToParts(at).find((part) => part.type === "timeZoneName")?.value ?? "";
  const [, sign, hours, minutes] = /GMT([+-])(\d+):(\d+)/.exec(name) ?? [];
  return sign ? (sign === "-" ? -1 : 1) * (Number(hours) * 60 + Number(minutes)) : 0;
};

/** Like Intl.DateTimeFormat in US English, for a moment as the clocks there show it. */
export const formatLocal = (timezone: string, options: Intl.DateTimeFormatOptions, at = new Date()): string =>
  new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(new Date(at.getTime() + utcOffset(timezone, at) * 60_000));
