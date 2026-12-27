/**
 * The hardware around the page. On the Echo this is the shell app's `window.BennyDevice`;
 * in an ordinary browser it is the space bar, or a tap on Benny, and the computer's microphone.
 */
export type DeviceEvent =
  | { type: "wake" }
  | { type: "level"; value: number }
  | { type: "listening"; on: boolean }
  | { type: "volume"; value: number }
  | { type: "muted"; on: boolean }
  | { type: "words"; text: string }
  | { type: "audio"; pcm: ArrayBuffer };

export interface Device {
  readonly name: string;
  readonly hubUrl: string;
  readonly token: string;
  startListening(): void;
  stopListening(): void;
  setSpeaking(on: boolean): void;
  setMuted(on: boolean): void;
  setBrightness(level: number): void;
  openSettings(): void;
}

const WORKLET = `registerProcessor("benny-mic", class extends AudioWorkletProcessor {
  constructor() { super(); this.out = new Int16Array(640); this.n = 0; this.at = 0; }
  process([[input]]) {
    if (!input) return true;
    const step = sampleRate / 16000;
    while (this.at < input.length) {
      const i = Math.floor(this.at), f = this.at - i, a = input[i], b = input[Math.min(i + 1, input.length - 1)];
      this.out[this.n++] = Math.max(-1, Math.min(1, a + (b - a) * f)) * 32767;
      if (this.n === 640) { this.port.postMessage(this.out.slice().buffer); this.n = 0; }
      this.at += step;
    }
    this.at -= input.length;
    return true;
  }
});`;

/** For trying things out on a computer. Listens only while asked to, and stops when you go quiet. */
export class BrowserDevice implements Device {
  readonly name = "browser";
  readonly hubUrl: string;
  readonly token: string;
  private stopMic: (() => void) | null = null;
  private muted = false;
  private starting = false;

  constructor(private emit: (event: DeviceEvent) => void) {
    const query = new URLSearchParams(location.search);
    // scripts/hub-dev.sh writes these for the development server. A build has neither.
    const [hub, token] = import.meta.env.DEV ? [import.meta.env.VITE_HUB, import.meta.env.VITE_TOKEN] : [];
    this.hubUrl = query.get("hub") ?? (hub as string | undefined) ?? "";
    this.token = query.get("token") ?? (token as string | undefined) ?? "";
  }

  async startListening() {
    if (this.muted || this.stopMic || this.starting) return;
    this.starting = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const context = new AudioContext(), url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
      await context.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      const node = new AudioWorkletNode(context, "benny-mic");
      const began = performance.now();
      let heard = 0, quietSince = began;
      node.port.onmessage = ({ data }) => {
        const pcm = data as ArrayBuffer;
        let sum = 0;
        const s = new Int16Array(pcm);
        for (const v of s) sum += (v / 32768) ** 2;
        const level = Math.min(1, Math.sqrt(sum / s.length) * 8), now = performance.now();
        this.emit({ type: "audio", pcm });
        this.emit({ type: "level", value: level });
        if (level > 0.12) { heard++; quietSince = now; }
        if ((heard > 4 && now - quietSince > 900) || now - began > (heard > 4 ? 15000 : 6000)) this.stopListening();
      };
      context.createMediaStreamSource(stream).connect(node);
      this.stopMic = () => { node.port.onmessage = null; stream.getTracks().forEach((t) => t.stop()); void context.close(); };
      this.emit({ type: "listening", on: true });
    } catch { this.emit({ type: "listening", on: false }); }
    this.starting = false;
  }
  stopListening() { if (!this.stopMic) return; this.stopMic(); this.stopMic = null; this.emit({ type: "listening", on: false }); }
  setSpeaking() {}
  setMuted(on: boolean) { this.muted = on; if (on) this.stopListening(); this.emit({ type: "muted", on }); }
  setBrightness() {}
  openSettings() {}
}
