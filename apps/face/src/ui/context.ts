/** What every screen gets to work with. */
import type { DeviceMessage, HubMessage, Tap } from "../../../../packages/protocol/src/index";
import type { Model } from "./model";

export type ViewName = "home" | "music" | "lights" | "timers" | "agents" | "weather" | "settings";
export type Done = Extract<HubMessage, { type: "tap.done" }>;

export interface Context {
  model: Model;
  /** The device's own clock, for things that only last a moment. */
  clock(): number;
  /** Does something by hand. When it fails, the reason is shown; the answer says whether it worked. */
  tap(what: Tap): Promise<Done | null>;
  send(message: DeviceMessage): boolean;
  go(view: ViewName): void;
  draw(): void;
  toast(message: string): void;
}
export interface View {
  root: HTMLElement;
  update(): void;
  /** Opened from the dock: start at its first page. */
  opened?(): void;
}
