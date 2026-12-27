import type { Sky, WeatherPanel } from "@benny/protocol";
import { z } from "zod";
import { log, reason } from "./log.ts";

/** Open-Meteo: free, with no account and no key. Its codes are in https://open-meteo.com/en/docs. */
const Forecast = z.object({
  current: z.object({ temperature_2m: z.number(), apparent_temperature: z.number(), is_day: z.number(), weather_code: z.number(), wind_speed_10m: z.number() }),
  hourly: z.object({
    time: z.array(z.number()),
    temperature_2m: z.array(z.number()),
    precipitation_probability: z.array(z.number().nullable()),
    weather_code: z.array(z.number()),
    is_day: z.array(z.number()),
  }),
  daily: z.object({ temperature_2m_max: z.array(z.number()), temperature_2m_min: z.array(z.number()) }),
});

const HOURS = 12;
const TIMEOUT_MS = 10_000;
const RETRY_MS = 60_000;

const SKIES: readonly (readonly [number, Sky, string])[] = [
  [0, "clear", "Clear"],
  [1, "clear", "Mostly clear"],
  [2, "partly-cloudy", "Partly cloudy"],
  [3, "cloudy", "Cloudy"],
  [48, "fog", "Foggy"],
  [57, "drizzle", "Drizzle"],
  [67, "rain", "Rain"],
  [77, "snow", "Snow"],
  [82, "rain", "Showers"],
  [86, "snow", "Snow showers"],
  [99, "thunder", "Thunderstorms"],
];
const skyOf = (code: number): { sky: Sky; text: string } => {
  const [, sky, text] = SKIES.find(([upTo]) => code <= upTo) ?? [0, "cloudy" as const, "Cloudy"];
  return { sky, text };
};

/** The weather at home, looked up while somebody can see it. */
export class Weather {
  private state: WeatherPanel;
  private watching = false;
  private looking: Promise<void> | null = null;
  private lookedAt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly place: { readonly url: string; readonly latitude: number; readonly longitude: number } | null,
    private readonly everyMs: number,
    private readonly changed: () => void,
  ) {
    this.state = {
      connection: place === null ? "not-connected" : "unreachable",
      message: place === null ? "No home location is set on the hub yet." : "Still looking outside.",
      now: null,
      today: null,
      hours: [],
      updatedAt: null,
    };
  }

  get isSetUp(): boolean {
    return this.place !== null;
  }

  panel(): WeatherPanel {
    return this.state;
  }

  watch(on: boolean): void {
    if (on === this.watching || this.place === null) return;
    this.watching = on;
    if (this.timer !== null) clearTimeout(this.timer);
    if (on) void this.loop();
  }

  /** The weather now, at most as old as one look. */
  async fresh(): Promise<WeatherPanel> {
    if (this.place !== null && Date.now() - this.lookedAt >= this.everyMs) await this.look();
    return this.state;
  }

  private async loop(): Promise<void> {
    await this.fresh();
    if (!this.watching) return;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.loop(), this.state.connection === "connected" ? this.everyMs : Math.min(this.everyMs, RETRY_MS));
  }

  private look(): Promise<void> {
    this.looking ??= this.lookOnce().finally(() => (this.looking = null));
    return this.looking;
  }

  private async lookOnce(): Promise<void> {
    const { place } = this;
    if (place === null) return;
    const url = new URL("/v1/forecast", place.url);
    // About ten kilometres is all the forecast can use, and all they need to know.
    url.search = new URLSearchParams({
      latitude: place.latitude.toFixed(1),
      longitude: place.longitude.toFixed(1),
      current: "temperature_2m,apparent_temperature,is_day,weather_code,wind_speed_10m",
      hourly: "temperature_2m,precipitation_probability,weather_code,is_day",
      daily: "temperature_2m_max,temperature_2m_min",
      forecast_hours: String(HOURS),
      forecast_days: "1",
      timezone: "auto",
      timeformat: "unixtime",
    }).toString();
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!response.ok) throw new Error(`It answered with ${response.status}.`);
      const { current, hourly, daily } = Forecast.parse(await response.json());
      const [high, low] = [daily.temperature_2m_max[0], daily.temperature_2m_min[0]];
      this.lookedAt = Date.now();
      this.state = {
        connection: "connected",
        now: { celsius: current.temperature_2m, feelsLike: current.apparent_temperature, ...skyOf(current.weather_code), isDay: current.is_day === 1, windKmh: current.wind_speed_10m },
        today: high === undefined || low === undefined ? null : { low, high },
        hours: hourly.time.map((at, i) => ({
          at: new Date(at * 1000).toISOString(),
          celsius: hourly.temperature_2m[i] ?? 0,
          sky: skyOf(hourly.weather_code[i] ?? 3).sky,
          isDay: hourly.is_day[i] === 1,
          rainChance: hourly.precipitation_probability[i] ?? 0,
        })),
        updatedAt: new Date().toISOString(),
      };
    } catch (error) {
      // Not logged with its address, which has the place in it.
      log.warn("weather.unreachable", { error: reason(error).replaceAll(url.href, "") });
      this.state = { ...this.state, connection: "unreachable", message: "The weather service isn't answering right now." };
    }
    this.changed();
  }
}
