import type { Answer, Home } from "./command.ts";
import { formatLocal } from "../localtime.ts";

export type WeatherCommand = { readonly topic: "weather" } & ({ readonly do: "now" } | { readonly do: "rain" } | { readonly do: "elsewhere" });

const topic = "weather" as const;
const is = (text: string, form: string): boolean => new RegExp(`^(?:${form})$`).test(text);
const NOW = "(?: (?:right now|now|today|outside|out|out there|outside today|outside right now|this (?:morning|afternoon|evening)|tonight))?";

export const readWeather = (said: string): WeatherCommand | null => {
  if (is(said, `(?:is it|will it|is it going to|does it|is it gonna)(?: be)? (?:rain|raining|snow|snowing|wet)${NOW}|(?:do i need|should i (?:take|bring)|will i need) (?:an umbrella|a raincoat|a rain jacket)${NOW}|any rain${NOW}`)) return { topic, do: "rain" };
  if (is(said, `(?:(?:whats|what is|hows|how is|tell me|check|give me) )?(?:the )?(?:weather|temperature|forecast|weather forecast)(?: like| look like| looking)?${NOW}|whats it like (?:outside|out|out there)${NOW}|how (?:cold|warm|hot) is it${NOW}|is it (?:cold|warm|hot|nice|windy|sunny)${NOW}|do i need a (?:jacket|coat|sweater)${NOW}`)) return { topic, do: "now" };
  if (/\b(?:weather|temperature|forecast|rain|snow)\b.* (?:in|for|on|at|tomorrow|next|this week|this weekend)\b/.test(said) && /^(?:whats|what is|hows|how is|will|is|tell|what|weather|forecast|the)\b/.test(said)) return { topic, do: "elsewhere" };
  return null;
};

const degrees = (celsius: number): string => {
  const whole = Math.round(celsius);
  return `${whole < 0 ? "minus " : ""}${Math.abs(whole)}`;
};
const LIKELY = 40;

export const runWeather = async (command: WeatherCommand, { weather, timezone }: Pick<Home, "weather" | "timezone">): Promise<Answer> => {
  if (!weather.isSetUp) return { say: "I don't know where home is yet, so I can't look up the weather." };
  if (command.do === "elsewhere") return { say: "I only know the weather here, for the next twelve hours." };
  const { connection, now, today, hours } = await weather.fresh();
  if (connection !== "connected" || now === null) return { say: "The weather service isn't answering right now." };
  const wet = hours.find((hour) => hour.rainChance >= LIKELY);
  const isWetNow = ["drizzle", "rain", "snow", "thunder"].includes(now.sky);
  const kind = (sky: string) => (sky === "snow" ? "Snow" : "Rain");
  const rain =
    isWetNow || wet === undefined
      ? ""
      : `${kind(wet.sky)} is likely around ${formatLocal(timezone, { hour: "numeric" }, new Date(wet.at))}.`;
  if (command.do === "rain") return { say: isWetNow ? `Yes, right now: ${now.text.toLowerCase()}.` : rain || "No, it looks dry for the next twelve hours." };
  return { say: [`${now.text}, ${degrees(now.celsius)} degrees.`, today === null ? "" : `Between ${degrees(today.low)} and ${degrees(today.high)} today.`, rain].filter(Boolean).join(" ") };
};
