import { expect, test } from "bun:test";
import { formatLocal, utcOffset } from "../src/localtime.ts";

test("minutes east of UTC, on both sides of zero and with half hours", () => {
  const winter = new Date("2026-01-15T12:00:00Z");
  expect(utcOffset("UTC", winter)).toBe(0);
  expect(utcOffset("America/New_York", winter)).toBe(-300);
  expect(utcOffset("America/New_York", new Date("2026-07-15T12:00:00Z"))).toBe(-240);
  expect(utcOffset("Asia/Kolkata", winter)).toBe(330);
});

test("British Columbia no longer changes its clocks, whatever Bun has heard", () => {
  const winter = new Date("2026-12-26T01:29:00Z");
  expect(utcOffset("America/Vancouver", winter)).toBe(-420);
  expect(formatLocal("America/Vancouver", { weekday: "long", hour: "numeric", minute: "2-digit" }, winter)).toBe("Friday 6:29 PM");
});
