/** The connection to the hub. Keeps trying for as long as the page is open. */
import { type DeviceMessage, type HubMessage, LINK_PATH } from "../../../packages/protocol/src/index";

export type LinkState = "online" | "offline" | "connecting";
type Say = Extract<HubMessage, { type: "say" }>;

export interface LinkEvents {
  onMessage(message: HubMessage): void;
  /** A sentence with its sound, or without one when the hub has no voice. */
  onSay(say: Say, audio: ArrayBuffer | null): void;
  onState(state: LinkState): void;
}

export class HubLink {
  private socket: WebSocket | null = null;
  private retry = 0;
  private waiting: Say | null = null;
  private welcomed = false;
  private closed = false;

  constructor(private url: string, private token: string, private device: string, private events: LinkEvents) { this.connect(); }

  get online() { return this.welcomed; }

  send(message: DeviceMessage) {
    if (!this.welcomed && message.type !== "hello") return false;
    if (this.socket?.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(message));
    return true;
  }
  sendAudio(pcm: ArrayBuffer) { if (this.welcomed && this.socket?.readyState === WebSocket.OPEN) this.socket.send(pcm); }
  close() { this.closed = true; this.socket?.close(); }

  private connect() {
    this.events.onState("connecting");
    let socket: WebSocket;
    try { socket = new WebSocket(this.url.replace(/\/$/, "") + LINK_PATH); } catch { this.again(); return; }
    this.socket = socket;
    socket.binaryType = "arraybuffer";
    socket.onopen = () => socket.send(JSON.stringify({ type: "hello", device: this.device, token: this.token, version: 1 } satisfies DeviceMessage));
    socket.onmessage = ({ data }) => {
      if (data instanceof ArrayBuffer) {
        const say = this.waiting;
        this.waiting = null;
        if (say) this.events.onSay(say, data);
        return;
      }
      let message: HubMessage;
      try { message = JSON.parse(data) as HubMessage; } catch { return; }
      if (message.type === "welcome") { this.welcomed = true; this.retry = 0; this.events.onState("online"); }
      if (message.type === "denied") this.retry = 6;
      if (message.type === "say") {
        // A sentence whose sound never came is still shown.
        if (this.waiting) this.events.onSay(this.waiting, null);
        this.waiting = null;
        if (message.audio) this.waiting = message;
        else this.events.onSay(message, null);
      }
      this.events.onMessage(message);
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.welcomed = false;
      this.waiting = null;
      this.again();
    };
  }
  private again() {
    if (this.closed) return;
    this.events.onState("offline");
    setTimeout(() => this.connect(), Math.min(30000, 800 * 2 ** this.retry++) * (0.8 + Math.random() * 0.4));
  }
}
