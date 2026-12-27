/** Plays the hub's music on this screen, when "echo" is where it should play. */
import type { DeviceMessage, PlayerOrder } from "../../../packages/protocol/src/index";

/** While he listens or speaks, the music steps back. */
const HUSHED = 0.18;

export class Player {
  private audio = new Audio();
  private order: PlayerOrder | null = null;
  private quiet = false;
  private report = 0;

  constructor(private hub: string, private send: (message: DeviceMessage) => boolean) {
    this.audio.preload = "auto";
    const now = () => this.at();
    this.audio.addEventListener("playing", now);
    this.audio.addEventListener("pause", now);
    this.audio.addEventListener("seeked", now);
    this.audio.addEventListener("ended", () => { if (this.order) this.send({ type: "player.ended", entry: this.order.entry }); });
    this.audio.addEventListener("error", () => { if (this.order && this.audio.getAttribute("src")) this.send({ type: "player.failed", entry: this.order.entry }); });
  }

  get playing() { return !!this.order && !this.audio.paused; }
  /** After every welcome: the hub has forgotten that this screen can play. */
  ready() { this.send({ type: "player.ready" }); }

  play(order: PlayerOrder | null) {
    const before = this.order;
    this.order = order;
    clearInterval(this.report);
    if (!order) { this.audio.pause(); this.audio.removeAttribute("src"); this.audio.load(); return; }
    if (before?.entry !== order.entry || before.audioPath !== order.audioPath) this.audio.src = new URL(order.audioPath, this.hub.replace(/^ws/, "http")).href;
    if (before?.entry !== order.entry || before.jump !== order.jump) this.audio.currentTime = Math.max(0, order.positionMs / 1000);
    this.loudness();
    if (order.playing) {
      // Another order can interrupt this one while it loads; that is not a failure. A song that can't be played raises "error".
      void this.audio.play().catch((e: DOMException) => { if (e.name === "NotAllowedError") this.at(); });
      this.report = window.setInterval(() => this.at(), 1000);
    } else this.audio.pause();
  }
  hush(on: boolean) { this.quiet = on; this.loudness(); }

  private loudness() { if (this.order) this.audio.volume = Math.max(0, Math.min(1, this.order.volume / 100)) * (this.quiet ? HUSHED : 1); }
  private at() { if (this.order) this.send({ type: "player.at", entry: this.order.entry, positionMs: Math.round(this.audio.currentTime * 1000), playing: !this.audio.paused }); }
}
