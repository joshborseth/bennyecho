/** Reads sentences beside the page. */
import { read } from "./voice";

const here = self as unknown as { onmessage(e: MessageEvent<{ id: number; samples: Float32Array; rate: number }>): void; postMessage(m: unknown): void };
here.onmessage = ({ data: { id, samples, rate } }) => here.postMessage({ id, track: read(samples, rate) });
