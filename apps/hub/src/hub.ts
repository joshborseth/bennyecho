import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { type HubMessage, LINK_PATH, type PanelName, type Tap } from "@benny/protocol";
import type { ServerWebSocket } from "bun";
import { z } from "zod";
import { AgentWatcher } from "./agents.ts";
import { Brain } from "./brain.ts";
import type { Config } from "./config.ts";
import { Gate } from "./gate.ts";
import { JoshifyLink } from "./joshify-link.ts";
import { Lights } from "./lights.ts";
import { log } from "./log.ts";
import { McpClient, tokenFromFile } from "./mcp.ts";
import { MusicPlayer } from "./music.ts";
import { type Parts, Session } from "./session.ts";
import { Store } from "./store.ts";
import { savedT3Token } from "./t3-login.ts";
import { T3 } from "./t3.ts";
import { Timers } from "./timers.ts";
import { createTools } from "./tools.ts";
import { Voice } from "./voice.ts";
import { Weather } from "./weather.ts";

const id = z.string().min(1).max(100);
const panel = z.enum(["music", "lights", "timers", "agents", "weather"]);
const FromDevice = z.discriminatedUnion("type", [
  z.object({ type: z.literal("hello"), device: id, token: z.string().max(500), version: z.number() }),
  z.object({ type: z.literal("listen.start"), turn: id }),
  z.object({ type: z.literal("listen.end"), turn: id }),
  z.object({ type: z.literal("text"), turn: id, text: z.string().max(4000) }),
  z.object({ type: z.literal("interrupt") }),
  z.object({ type: z.literal("answer"), ask: id, yes: z.boolean() }),
  z.object({ type: z.literal("music"), action: z.enum(["play", "pause", "next", "previous"]) }),
  z.object({ type: z.literal("timer.cancel"), timer: id }),
  z.object({ type: z.literal("say.done"), turn: id }),
  z.object({ type: z.enum(["panel.open", "panel.close"]), panel }),
  // What is tapped is read in panels.ts, so a wrong one still gets an answer.
  z.object({ type: z.literal("tap"), id, do: z.custom<Tap>() }),
  z.object({ type: z.literal("player.ready") }),
  z.object({ type: z.literal("player.at"), entry: id, positionMs: z.number().min(0), playing: z.boolean() }),
  z.object({ type: z.enum(["player.ended", "player.failed"]), entry: id }),
]);

interface Link {
  session: Session | null;
  hello: ReturnType<typeof setTimeout> | null;
}
type Socket = ServerWebSocket<Link>;

export interface Hub {
  readonly port: number;
  stop(): void;
}

const AUDIO_PATH = "/audio/";
const digest = (text: string) => createHash("sha256").update(text).digest();
const isToken = (given: string, wanted: string | undefined): boolean =>
  // Compared in full even for a device nobody knows, so the time taken tells nothing.
  timingSafeEqual(digest(given), digest(wanted ?? "")) && wanted !== undefined;

export const startHub = (config: Config): Hub => {
  const { waits } = config;
  const sessions = new Map<string, Session>();
  const connected = () => [...sessions.values()].filter((session) => session.isConnected);

  const gate = new Gate({
    answerMs: waits.answer,
    letterMs: waits.answerPerLetter,
    minConfidence: waits.minYesConfidence,
    settleMs: waits.answerSettle,
  });
  const store = new Store(config.dataDir, gate);
  const timers = new Timers(store, waits.ring, {
    changed: (device) => sessions.get(device)?.showTimers(),
    done: (timer) => sessions.get(timer.device)?.timerDone(timer),
  });
  const audioKey = randomBytes(16).toString("hex");
  const link: JoshifyLink | null =
    config.music?.sessionUrl == null
      ? null
      : new JoshifyLink(config.music.sessionUrl, waits.reconnect, {
          changed: () => music.follow(),
          notice: (message) => connected().forEach((session) => session.problem(message)),
          volume: (percent) => music.setEchoVolume(percent),
          joined: () => music.joined(),
        });
  const music: MusicPlayer = new MusicPlayer(
    config.music && new McpClient({ name: "Joshify", url: config.music.url, token: tokenFromFile("Joshify", config.music.tokenFile) }),
    link,
    waits.musicPoll,
    waits.playerGrace,
    audioKey,
    {
      music: (now) => connected().forEach((session) => session.showMusic(now)),
      panel: () => connected().forEach((session) => session.panels.changed("music")),
    },
  );
  const lights = new Lights(config.lightsUrl, waits, () => connected().forEach((session) => session.panels.changed("lights")));
  const weather = new Weather(config.weather, waits.weather, () => connected().forEach((session) => session.panels.changed("weather")));
  const t3 = new T3(
    config.agents && new McpClient({ name: "T3 Code", url: config.agents.url, token: savedT3Token(config.agents.url, config.agents.tokenFile) }),
    gate,
  );
  const watcher = new AgentWatcher(t3, waits.agentsPoll, {
    cards: (cards) => connected().forEach((session) => session.showAgents(cards)),
    news: (news) => connected().forEach((session) => session.agentNews(news)),
    signedOut: () => connected().forEach((session) => session.problem("T3 Code wants a new sign-in. Run bun run t3-login on the server.")),
    panel: () => connected().forEach((session) => session.panels.changed("agents")),
  });
  const parts: Parts = {
    config,
    gate,
    store,
    timers,
    music,
    lights,
    weather,
    t3,
    watcher,
    voice: new Voice(config.voiceUrl, waits),
    brain: new Brain(config.claude, createTools({ timers, store, music, lights, t3 }), waits.slowTool),
    names: () => [...lights.names, ...watcher.projectNames],
    watching: () => follow(),
  };

  /** Music, agents and the weather are only followed while somebody could see it. */
  const follow = () => {
    const isWatched = connected().length > 0;
    const isOpen = (panel: PanelName) => connected().some((session) => session.panels.shows(panel));
    music.watch(isWatched);
    watcher.watch(isWatched);
    watcher.watchClosely(isOpen("agents"));
    weather.watch(isOpen("weather"));
  };

  /** Songs for the Echo. It can't reach Joshify itself, and has no business there. */
  const sendAudio = async (request: Request, url: URL): Promise<Response> => {
    const isMine = timingSafeEqual(digest(url.searchParams.get("key") ?? ""), digest(audioKey));
    const answer = isMine ? await music.audio(url.pathname.slice(AUDIO_PATH.length), request.headers.get("range"), request.signal).catch(() => null) : null;
    if (answer === null) return new Response("Not found", { status: 404 });
    const headers = new Headers({ "access-control-allow-origin": "*" });
    for (const name of ["content-type", "content-length", "content-range", "accept-ranges"]) {
      const value = answer.headers.get(name);
      if (value !== null) headers.set(name, value);
    }
    return new Response(answer.body, { status: answer.status, headers });
  };

  const say = (socket: Socket, message: HubMessage) => void socket.send(JSON.stringify(message));
  const deny = (socket: Socket, why: string) => {
    say(socket, { type: "denied", reason: why });
    socket.close(4001, "denied");
  };
  /** Which socket speaks for a device now. The newest wins, so a dead connection never locks a screen out. */
  const sockets = new Map<string, Socket>();

  const greet = (socket: Socket, { device, token, version }: Extract<z.infer<typeof FromDevice>, { type: "hello" }>) => {
    if (socket.data.hello !== null) clearTimeout(socket.data.hello);
    socket.data.hello = null;
    if (!isToken(token, config.devices.get(device))) {
      log.warn("device.denied", { address: socket.remoteAddress });
      return deny(socket, "I don't know this screen. Check its device token.");
    }
    if (version !== 1) return deny(socket, "This screen and the hub speak different versions.");
    const before = sockets.get(device);
    if (before !== undefined && before !== socket) {
      before.data.session?.disconnect();
      before.data.session = null;
      deny(before, "Another screen took over this name.");
    }
    const session = sessions.get(device) ?? new Session(device, parts);
    sessions.set(device, session);
    sockets.set(device, socket);
    socket.data.session = session;
    log.info("device.connected", { device });
    session.connect((message, audio) => {
      socket.cork(() => {
        say(socket, message);
        if (audio !== undefined) socket.send(audio);
      });
    });
    follow();
  };

  const server = Bun.serve<Link>({
    hostname: config.host,
    port: config.port,
    fetch: (request, server) => {
      const url = new URL(request.url);
      const { pathname } = url;
      if (pathname.startsWith(AUDIO_PATH) && request.method === "GET") return sendAudio(request, url);
      if (pathname === "/health") return Response.json({ ok: true, brain: config.claude.apiKey !== null });
      if (pathname !== LINK_PATH) return new Response("Not found", { status: 404 });
      return server.upgrade(request, { data: { session: null, hello: null } }) ? undefined : new Response("This is a WebSocket.", { status: 426 });
    },
    websocket: {
      maxPayloadLength: 1024 * 1024,
      idleTimeout: 60,
      sendPings: true,
      open: (socket) => {
        socket.data.hello = setTimeout(() => deny(socket, "No hello came."), waits.hello);
      },
      message: (socket, data) => {
        const { session } = socket.data;
        if (typeof data !== "string") return session?.audio(new Uint8Array(data));
        let message: z.infer<typeof FromDevice>;
        try {
          message = FromDevice.parse(JSON.parse(data));
        } catch {
          log.warn("device.unreadable", { device: session?.device });
          return;
        }
        if (message.type === "hello") {
          if (session === null) greet(socket, message);
          return;
        }
        // Before a good hello, a socket can do nothing at all.
        session?.receive(message);
      },
      close: (socket) => {
        if (socket.data.hello !== null) clearTimeout(socket.data.hello);
        const { session } = socket.data;
        if (session === null || sockets.get(session.device) !== socket) return;
        sockets.delete(session.device);
        session.disconnect();
        log.info("device.gone", { device: session.device });
        follow();
      },
    },
  });

  timers.resume();
  lights.start();
  log.info("hub.started", {
    address: `${server.hostname}:${server.port}`,
    model: config.claude.model,
    brain: config.claude.apiKey !== null,
    music: config.music !== null,
    lights: config.lightsUrl !== null,
    agents: config.agents !== null,
    weather: config.weather !== null,
    devices: config.devices.size,
  });

  return {
    port: server.port ?? config.port,
    stop: () => {
      connected().forEach((session) => session.disconnect());
      sessions.clear();
      follow();
      lights.stop();
      timers.stop();
      // Not awaited: in Bun 1.3 it never finishes once the hub has turned a screen away. The port closes at once.
      void server.stop(true);
      store.close();
    },
  };
};

