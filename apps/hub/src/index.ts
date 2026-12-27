import { ConfigError, readConfig } from "./config.ts";
import { startHub } from "./hub.ts";
import { log } from "./log.ts";

try {
  const config = readConfig(process.env);
  if (config.devices.size === 0) log.warn("hub.no_devices", { fix: "Set BENNY_DEVICES to echo:<token>. Until then no screen can connect." });
  const hub = startHub(config);
  const stop = () => {
    hub.stop();
    process.exit(0);
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  console.error(error.message);
  process.exit(1);
}
