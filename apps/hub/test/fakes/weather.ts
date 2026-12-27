/** Open-Meteo's /v1/forecast, with the shape it really answers with. */
export class FakeWeather {
  readonly asked: URL[] = [];
  celsius = -3.4;
  /** WMO code: 3 is cloudy, 73 is snow. */
  code = 3;
  /** Percent for each of the next hours. */
  rain = [0, 5, 10, 60, 80, 20, 0, 0, 0, 0, 0, 0];
  isDown = false;
  private readonly server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => {
      this.asked.push(new URL(request.url));
      if (this.isDown) return new Response("no", { status: 503 });
      const start = Math.floor(Date.now() / 3600_000) * 3600;
      return Response.json({
        latitude: 1, longitude: 2, utc_offset_seconds: 0, timezone: "UTC",
        current: { time: start, interval: 900, temperature_2m: this.celsius, apparent_temperature: this.celsius - 4, is_day: 1, weather_code: this.code, wind_speed_10m: 12 },
        hourly: {
          time: this.rain.map((_, at) => start + at * 3600), temperature_2m: this.rain.map((_, at) => at), precipitation_probability: this.rain,
          weather_code: this.rain.map((chance) => (chance >= 50 ? 73 : 3)), is_day: this.rain.map(() => 1),
        },
        daily: { time: [start], temperature_2m_max: [1.2], temperature_2m_min: [-8.7] },
      });
    },
  });

  get url(): string {
    return `http://127.0.0.1:${this.server.port}`;
  }
  stop(): void {
    void this.server.stop(true);
  }
}
