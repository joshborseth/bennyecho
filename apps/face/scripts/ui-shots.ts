/**
 * Screenshots every state of the interface at 1280 x 800, all at once, and checks each one:
 * nothing runs off the screen, nothing is cut off, buttons are big enough, text stands out, nothing moves while resting.
 *
 * Usage: bun scripts/ui-shots.ts <folder> [state ...]
 */
import { chromium, type Page } from "playwright-core";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const args = process.argv.slice(2);
const out = args.shift();
if (!out) throw new Error("Which folder should the pictures go in?");
const RESTING = /^(home|quiet|muted|lights|timers-none|weather)/;

const server = await createServer({
  root: fileURLToPath(new URL("..", import.meta.url)), logLevel: "error",
  // Its own cache, so it never disturbs the dev server someone else has open.
  cacheDir: "node_modules/.vite-ui-shots", optimizeDeps: { noDiscovery: true },
  server: { host: "127.0.0.1", port: 5298, strictPort: true, hmr: false },
});
await server.listen();
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? `${homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell`,
});

/** Runs in the page. Returns what is wrong with the layout. */
const inspect = ({ resting, long }: { resting: boolean; long: boolean }) => {
  const wrong: string[] = [];
  const seen = (e: Element) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility === "visible" && Number(s.opacity) > 0 && r.top < 800 && r.left < 1280; };
  const name = (e: Element) => `.${String(e.className.toString()).split(" ").join(".")}`;
  for (const e of document.querySelectorAll(".bny .view.on, .bny .speech, .bny .modal, .bny .dock, .bny .mic, .bny .gear, .bny .toast, .bny .loudness, .bny .away, .bny .ring-bar")) {
    if (!seen(e)) continue;
    const r = e.getBoundingClientRect();
    if (r.right > 1281 || r.bottom > 801 || r.top < -1) wrong.push(`${name(e)} runs off the screen`);
  }
  for (const b of document.querySelectorAll(".bny button")) {
    const r = b.getBoundingClientRect();
    if (seen(b) && (Math.round(r.width) < 64 || Math.round(r.height) < 64)) wrong.push(`${name(b)} is only ${Math.round(r.width)}x${Math.round(r.height)}`);
    if (!b.getAttribute("aria-label")) wrong.push(`${name(b)} has no label`);
  }
  for (const e of document.querySelectorAll(".bny b, .bny span, .bny h1, .bny h2, .bny p, .bny .words, .bny .question, .bny .detail, .bny .heard, .bny .date, .bny .time")) {
    if (!seen(e) || !e.textContent) continue;
    const s = getComputedStyle(e), size = parseFloat(s.fontSize);
    if (s.overflow !== "visible" && !long && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + size * 0.3)) wrong.push(`${name(e)} "${e.textContent.slice(0, 30)}" is cut off`);
  }
  // Pieces of one screen must not lie on top of each other.
  const blocks = [...document.querySelectorAll(".bny .view.on .time, .bny .view.on .date, .bny .weather-line, .bny .now, .bny .rooms, .bny .shelves, .bny .playing, .bny .controls, .bny .view.on .head, .bny .keyboard, .bny .dock, .bny .toast, .bny .speech, .bny .question, .bny .detail, .bny .bottom")].filter(seen);
  blocks.forEach((a, i) => blocks.slice(i + 1).forEach((b) => {
    const p = a.getBoundingClientRect(), q = b.getBoundingClientRect(), w = Math.min(p.right, q.right) - Math.max(p.left, q.left), h = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top);
    // A short message may lie on top of a screen, and the keyboard covers everything.
    if ([a, b].some((e) => e.matches(".toast, .speech.small, .keyboard"))) return;
    if (!a.contains(b) && !b.contains(a) && w > 2 && h > 2) wrong.push(`${name(a)} and ${name(b)} overlap by ${Math.round(h)}px`);
  }));
  if (document.activeElement !== document.body) wrong.push(`${name(document.activeElement!)} was focused by itself`);
  const moving = document.getAnimations().filter((a) => a.playState === "running").length;
  if (resting && moving) wrong.push(`${moving} animations while resting`);
  return wrong;
};

/** Compares each piece of text with the pixels really behind it, taken from a second picture with the text hidden. */
async function contrast(page: Page) {
  await page.addStyleTag({ content: ".bny * { transition: none !important; animation: none !important; }" });
  const texts = await page.evaluate(() => {
    const found: { what: string; colour: string; box: number[] }[] = [];
    // Scrolled out of sight, or under the keyboard or a note.
    const seenOut = (e: Element) => { const r = e.getBoundingClientRect(), hit = document.elementsFromPoint(Math.min(1279, r.left + Math.min(r.width / 2, 40)), r.top + r.height / 2); return hit.length > 0 && getComputedStyle(e).pointerEvents !== "none" && !(hit[0] === e || hit[0].contains(e) || e.contains(hit[0])); };
    const walk = document.createTreeWalker(document.querySelector(".bny")!, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const node = walk.currentNode, parent = node.parentElement!, style = getComputedStyle(parent), range = document.createRange();
      if (!node.textContent!.trim() || style.visibility !== "visible" || parent.closest("[disabled]") || seenOut(parent)) continue;
      let opacity = 1;
      for (let e: Element | null = parent; e; e = e.parentElement) opacity *= Number(getComputedStyle(e).opacity);
      range.selectNodeContents(node);
      // Only the part that shows: inside its parent, and without the empty space above and below large type.
      const all = range.getBoundingClientRect(), p = parent.getBoundingClientRect(), trim = parseFloat(style.fontSize) > 90 ? all.height * 0.22 : 0;
      const left = Math.max(all.left, p.left), top = all.top + trim, r = { left, top, width: Math.min(all.right, p.right) - left, height: all.height - trim * 2, bottom: all.bottom - trim };
      if (r.width < 2 || r.bottom < 0 || r.top > 800 || opacity === 0) continue;
      const rgb = style.color.match(/[\d.]+/g)!.map(Number);
      found.push({ what: node.textContent!.slice(0, 24), colour: JSON.stringify([...rgb.slice(0, 3), opacity]), box: [r.left, r.top, r.width, r.height].map(Math.round) });
    }
    return found;
  });
  await page.addStyleTag({ content: ".bny * { color: transparent !important; -webkit-text-fill-color: transparent !important; } .bny .icon { opacity: 0 !important; }" });
  const bare = (await page.screenshot()).toString("base64");
  return page.evaluate(async ({ bare, texts }) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${bare}`)).blob()), canvas = new OffscreenCanvas(1280, 800), g = canvas.getContext("2d", { willReadFrequently: true })!;
    g.drawImage(image, 0, 0);
    const light = (c: number[]) => { const [r, gr, b] = c.map((v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * gr + 0.0722 * b; };
    const low: string[] = [];
    for (const { what, colour, box: [x, y, w, h] } of texts) {
      const [r, gr, b, a] = JSON.parse(colour) as number[], px = g.getImageData(Math.max(0, x), Math.max(0, y), Math.max(1, w), Math.max(1, h)).data, all: number[] = [];
      for (let i = 0; i < px.length; i += 4 * 7) {
        const back = [px[i], px[i + 1], px[i + 2]], front = [r, gr, b].map((v, k) => v * a + back[k] * (1 - a)), [m, n] = [light(back), light(front)].sort((p, q) => q - p);
        all.push((m + 0.05) / (n + 0.05));
      }
      all.sort((p, q) => p - q);
      const worst = all[Math.floor(all.length * 0.03)];
      if (worst < 4.5) low.push(`"${what}" has contrast ${worst.toFixed(2)}`);
    }
    return low;
  }, { bare, texts });
}

let failures = 0;
try {
  await mkdir(out, { recursive: true });
  const first = await browser.newPage();
  await first.goto("http://127.0.0.1:5298/ui.html?state=quiet");
  const known = await first.evaluate(() => (window as unknown as { demoStates: string[] }).demoStates);
  await first.close();
  const states = args.length ? args : known;
  await Promise.all(states.map(async (state) => {
    const problems: string[] = [];
    if (!known.includes(state)) { console.log(`no state called ${state}`); failures++; return; }
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on("pageerror", (e) => problems.push(`error: ${String(e).slice(0, 300)}`));
    page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") problems.push(m.text().slice(0, 200)); });
    await page.goto(`http://127.0.0.1:5298/ui.html?still&state=${state}`);
    await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 20_000 });
    await page.waitForTimeout(state.startsWith("music-") || state.startsWith("agent-") ? 1700 : 650);
    await page.screenshot({ path: `${out}/${state}.png` });
    problems.push(...await page.evaluate(inspect, { resting: RESTING.test(state), long: state.includes("long") }), ...await contrast(page));
    if (problems.length) { failures++; console.log(`${state}\n  ${problems.join("\n  ")}`); }
    await page.close();
  }));
  // Contact sheets, six to a page, for a quick look at everything together.
  const sheets = Array.from({ length: Math.ceil(states.length / 6) }, (_, i) => states.slice(i * 6, i * 6 + 6));
  await Promise.all(sheets.map(async (group, i) => {
    const file = `${out}/sheet-${i + 1}.html`;
    await writeFile(file, `<style>body{margin:0;display:grid;grid-template-columns:1fr 1fr;grid-gap:10px;background:#777;font:20px sans-serif;color:#fff}img{width:100%;display:block}</style>${group.map((s) => `<div>${s}<img src="${s}.png"></div>`).join("")}`);
    const page = await browser.newPage({ viewport: { width: 1610, height: 1600 } });
    await page.goto(`file://${file}`);
    await page.screenshot({ path: `${out}/sheet-${i + 1}.png` });
    await page.close();
  }));
  console.log(`${states.length} states in ${out}, ${failures} with problems`);
} finally {
  await browser.close();
  await server.close();
}
process.exit(failures ? 1 : 0);
