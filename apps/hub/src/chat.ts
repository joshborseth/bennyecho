/**
 * Talks with Benny in the terminal, without an Echo: bun run chat
 *
 * It opens a real connection and does what a screen does. By default it runs a hub
 * of its own, with the same settings but its own memories and timers. To talk to a
 * hub that already runs: BENNY_CHAT_TOKEN=... bun run chat ws://127.0.0.1:5210
 */
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { type DeviceMessage, type HubMessage, LINK_PATH } from "@benny/protocol";
import { ConfigError, readConfig } from "./config.ts";
import { type Hub, startHub } from "./hub.ts";
import { silenceLogs } from "./log.ts";

const HELP = "Type to talk. /yes and /no press a button, /stop cuts him off, /quit leaves.";
const dim = (text: string) => (process.stdout.isTTY ? `\x1b[2m${text}\x1b[0m` : text);

const open = (): { address: string; token: string; hub: Hub | null } => {
  const [address] = process.argv.slice(2);
  if (address !== undefined) {
    const token = process.env["BENNY_CHAT_TOKEN"];
    if (!token) throw new ConfigError("Set BENNY_CHAT_TOKEN to the token of a device called chat in the hub's BENNY_DEVICES.");
    return { address: address.replace(/\/$/, ""), token, hub: null };
  }
  silenceLogs();
  const token = randomBytes(32).toString("hex");
  const config = readConfig(process.env);
  const hub = startHub({ ...config, host: "127.0.0.1", port: 0, devices: new Map([["chat", token]]), dataDir: join(config.dataDir, "chat") });
  const parts = Object.entries({ claude: config.claude.apiKey, music: config.music, lights: config.lightsUrl, agents: config.agents });
  console.log(dim(parts.map(([name, set]) => `${name} ${set === null ? "off" : "on"}`).join(", ")));
  return { address: `ws://127.0.0.1:${hub.port}`, token, hub };
};

const main = () => {
  const { address, token, hub } = open();
  const socket = new WebSocket(address + LINK_PATH);
  let ask: string | null = null;
  let turn = 0;
  let isLeaving = false;
  const send = (message: DeviceMessage) => socket.send(JSON.stringify(message));
  const quit = (code = 0): never => {
    isLeaving = true;
    socket.close();
    hub?.stop();
    process.exit(code);
  };
  const show = (message: HubMessage) => {
    switch (message.type) {
      case "denied":
        console.log(message.reason);
        return quit(1);
      case "say":
        if (message.text !== "") console.log(`Benny: ${message.text}`);
        if (message.last) send({ type: "say.done", turn: message.turn });
        return;
      case "sound":
        return console.log(dim(`(${message.sound})`));
      case "ask":
        ask = message.ask;
        return console.log(dim("(yes or no, until " + new Date(message.expiresAt).toLocaleTimeString() + ")"));
      case "ask.closed":
        ask = null;
        return;
      case "card":
        return console.log([message.card.title, ...message.card.lines.map((line) => `  ${line}`)].join("\n"));
      case "agents":
        return message.agents.forEach((agent) => console.log(dim(`[${agent.status}] ${agent.title}${agent.summary === undefined ? "" : `: ${agent.summary}`}`)));
      case "music":
        return message.music === null ? undefined : console.log(dim(`${message.music.playing ? "Playing" : "Paused"}: ${message.music.title}, ${message.music.artist}`));
      case "timers":
        return message.timers.forEach((timer) => console.log(dim(`Timer ${timer.label ?? ""} until ${new Date(timer.endsAt).toLocaleTimeString()}`)));
      case "problem":
        return console.log(dim(`! ${message.message}`));
    }
  };
  socket.addEventListener("message", ({ data }) => typeof data === "string" && show(JSON.parse(data) as HubMessage));
  socket.addEventListener("error", () => {
    console.log("No hub answers there.");
    quit(1);
  });
  socket.addEventListener("close", () => {
    if (isLeaving) return;
    console.log("The hub hung up.");
    quit(1);
  });
  socket.addEventListener("open", async () => {
    send({ type: "hello", device: "chat", token, version: 1 });
    console.log(HELP);
    for await (const line of console) {
      const text = line.trim();
      if (text === "/quit") quit();
      else if (text === "/stop") send({ type: "interrupt" });
      else if (text === "/yes" || text === "/no") {
        if (ask === null) console.log(dim("He asked nothing."));
        else send({ type: "answer", ask, yes: text === "/yes" });
      } else if (text.startsWith("/")) console.log(HELP);
      else if (text !== "") send({ type: "text", turn: `chat-${++turn}`, text });
    }
    quit();
  });
};

try {
  main();
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  console.error(error.message);
  process.exit(1);
}
