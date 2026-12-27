/** One line of JSON per event. What Josh says and what services answer are never logged. */
type Fields = Record<string, string | number | boolean | null | undefined>;

let quiet = false;
export const silenceLogs = (): void => {
  quiet = true;
};

const write = (level: "info" | "warn" | "error") => (event: string, fields: Fields = {}): void => {
  if (quiet) return;
  const line = JSON.stringify({ at: new Date().toISOString(), level, event, ...fields });
  if (level === "info") console.log(line);
  else console.error(line);
};

export const log = { info: write("info"), warn: write("warn"), error: write("error") };

/** An error in a few words, without the request or headers it may carry. */
export const reason = (error: unknown): string =>
  (error instanceof Error ? `${error.name}: ${error.message}` : String(error)).replace(/\s+/g, " ").slice(0, 200);
