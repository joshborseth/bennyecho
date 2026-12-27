import { expect, test } from "bun:test";
import { localTime, setOffset } from "./clock";

test("the hub's offset wins over the device's own time zone", () => {
  const noon = Date.UTC(2026, 11, 25, 19, 0);
  expect(localTime(noon).getTime()).toBe(noon);
  setOffset(undefined);
  expect(localTime(noon).getTime()).toBe(noon);
  setOffset(-420);
  expect(localTime(noon).getHours()).toBe(12);
  setOffset(330);
  expect([localTime(noon).getDate(), localTime(noon).getHours(), localTime(noon).getMinutes()]).toEqual([26, 0, 30]);
});
