/** Puts it together: Benny, the interface around him, his voice, and the line to his hub. */
import type { CatSound } from "../../../packages/protocol/src/index";
import { openBenny } from "./benny";
import { setOffset } from "./clock";
import { BrowserDevice, type Device, type DeviceEvent } from "./device";
import { Life } from "./life";
import { HubLink } from "./link";
import { Player } from "./player";
import { Speaker } from "./speaker";
import { mountUi } from "./ui/index";
import type { Look } from "./ui/settings";

const query = new URLSearchParams(location.search), still = query.has("still");
const canvas = document.getElementById("benny") as HTMLCanvasElement;

// Real recordings of real cats, see apps/voice/sounds/SOURCES.md.
const recordings = Object.entries(import.meta.glob("../../voice/sounds/*.wav", { eager: true, query: "?url", import: "default" }) as Record<string, string>);
const soundsOf = (kind: CatSound) => recordings.filter(([path]) => new RegExp(`/${kind}(-\\d+)?\\.wav$`).test(path)).map(([, url]) => url);

let life: Life | null = null, turn = "", night = 0, nightNow = 0, wasSpeaking = false, purring = false;
const benny = await openBenny(canvas, {
  still,
  beforeFrame(seconds) {
    life?.update();
    if (nightNow !== night) {
      nightNow += Math.sign(night - nightNow) * Math.min(Math.abs(night - nightNow), seconds / 4);
      benny.setNight(nightNow);
    }
    // The microphone has to know about every sound he makes, so he does not wake himself.
    const speaking = speaker.speaking || purring;
    if (speaking !== wasSpeaking) { wasSpeaking = speaking; device.setSpeaking(speaking); player?.hush(speaking || Boolean(life?.listening)); }
  },
});

const speaker = new Speaker({
  onSentence: (text) => ui.setSpeaking(text),
  onDone: (done) => { ui.setSpeaking(null); link?.send({ type: "say.done", turn: done }); },
  onPurr: (on) => { purring = on; benny.setPurring(on); },
  onSound: (samples, rate) => benny.prepare(samples, rate),
  onVoice: (voice) => benny.say(voice),
  onHush: () => benny.hush(),
}, { meow: soundsOf("meow"), chirp: soundsOf("chirp"), trill: soundsOf("trill"), purr: soundsOf("purr") });

function onDevice(event: DeviceEvent) {
  switch (event.type) {
    case "wake": life?.stir(); break;
    case "listening":
      if (life) { life.listening = event.on; life.stir(); }
      player?.hush(event.on || speaker.speaking);
      ui.setListening(event.on);
      benny.hear(0);
      if (event.on) {
        speaker.stop();
        ui.setSpeaking(null);
        turn = crypto.randomUUID?.() ?? String(Date.now());
        link?.send({ type: "listen.start", turn });
      } else if (turn) link?.send({ type: "listen.end", turn });
      break;
    case "audio": link?.sendAudio(event.pcm); break;
    case "level": ui.setListening(true, event.value); benny.hear(event.value); break;
    case "volume": ui.setVolume(event.value); break;
    case "muted": muted = event.on; ui.setMuted(muted); break;
  }
}
const echo = (window as { BennyDevice?: Device & { muted: boolean; volume: number } }).BennyDevice;
const device: Device = echo ?? new BrowserDevice(onDevice);
if (echo) window.addEventListener("benny-device", (e) => onDevice((e as CustomEvent<DeviceEvent>).detail));
let muted = echo?.muted ?? false;

/** He needs his hub to understand words. Without it he can only answer like a cat. */
function talkToHim() {
  if (life?.listening) return device.stopListening();
  if (speaker.speaking) { link?.send({ type: "interrupt" }); speaker.stop(); ui.setSpeaking(null); }
  if (link?.online) device.startListening();
  else void speaker.cat("meow");
}

const ui = mountUi(document.getElementById("ui")!, {
  send(message) {
    if (message.type === "interrupt") speaker.stop();
    return link?.send(message) ?? false;
  },
  startListening: talkToHim,
  stopListening: () => device.stopListening(),
  toggleMute: () => { muted = !muted; device.setMuted(muted); ui.setMuted(muted); },
  openSettings: () => device.openSettings(),
  onRoom: (room) => benny.setRoom(room),
  onNight: (on) => { night = on ? 1 : 0; device.setBrightness(on ? 0.12 : 0.85); },
}, { look: (query.get("look") as Look | null) ?? undefined });
ui.setMuted(muted);
if (echo) ui.setVolume(echo.volume);

const link = device.hubUrl ? new HubLink(device.hubUrl, device.token, device.name, {
  onState: (state) => ui.setConnection(state),
  onSay: (say, audio) => speaker.say(say.turn, say.text, say.last, audio),
  onMessage(message) {
    if (message.type === "welcome") { setOffset(message.utcOffset); player?.ready(); }
    if (message.type === "player") player?.play(message.play);
    if (message.type === "mood" && life) life.hubMood = message.mood;
    if (message.type === "music") { const on = Boolean(message.music?.playing); if (life) life.music = on; benny.setMusic(on); }
    if (message.type === "sound") void speaker.cat(message.sound);
    if (message.type === "ask" || message.type === "problem") { life?.stir(); }
    ui.receive(message);
  },
}) : null;
const player = link ? new Player(device.hubUrl, (message) => link.send(message)) : null;
if (!link) ui.setConnection(still ? "online" : "offline");

if (!still) {
  life = new Life(benny, speaker, talkToHim, document.body);
  window.addEventListener("keydown", (e) => { if (e.code === "Space" && !e.repeat) talkToHim(); });
}
/** For the console and tests: benny, link, and ask("set a timer for two minutes") without a microphone. */
Object.assign(window, { benny, ui, life, speaker, link, player, ask: (text: string) => link?.send({ type: "text", turn: String(Date.now()), text }) });
document.body.dataset.ready = "1";
