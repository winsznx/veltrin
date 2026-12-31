/**
 * Records what Chrome shows while a gate drives the app: every frame Chrome draws, at the screen's own
 * pixels, with the time it was drawn, and where the pointer went and pressed. Nothing is written
 * unless the gate is given a directory, so the same run works with or without a recording.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { chromium, type Browser, type BrowserContextOptions, type CDPSession, type Locator, type Page } from "playwright-core";
import { assert, sleep } from "@veltrin/chains/util";
import { findChrome } from "../../../apps/web/scripts/chrome.ts";

const WIDTH = 1280;
const HEIGHT = 720;
/** What headless Chrome keeps of the window's height for its own bar. */
const CHROME_BAR = 87;
/** How long the pointer rests on a control before it presses. */
const REST_MS = 450;
const KEY_MS = 70;
const STILL_SCALE = 2;

/** A window of the size asked for, with no time zone or theme of the machine it runs on. */
export const SCREEN: BrowserContextOptions = { viewport: null, timezoneId: "UTC", locale: "en-US", colorScheme: "light" };

interface Entry {
  at: number;
  kind: "mark" | "point" | "press" | "type" | "still";
  label: string;
  x?: number;
  y?: number;
}

export interface Screen {
  /** Names the moment, so a cut can find it. */
  mark(label: string): void;
  press(control: Locator, label: string): Promise<void>;
  type(field: Locator, text: string, label: string): Promise<void>;
  /** Draws the page again at `STILL_SCALE` times the recording's pixels, for a close-up. */
  still(label: string): Promise<void>;
  stop(): Promise<void>;
}

export async function launchScreen(scale: number): Promise<Browser> {
  const executablePath = findChrome();
  assert(executablePath !== null, "this run needs Chrome or Chromium. Install one, or set CHROME_PATH to its executable");
  return chromium.launch({ executablePath, args: [`--force-device-scale-factor=${scale}`, `--window-size=${WIDTH},${HEIGHT + CHROME_BAR}`, "--hide-scrollbars"] });
}

/** Drives `page` with a real pointer, and records it under `directory/name` when there's a directory. */
export async function openScreen(page: Page, name: string, directory: string | null, scale: number): Promise<Screen> {
  const log: Entry[] = [];
  const note = (entry: Omit<Entry, "at">): number => log.push({ at: Date.now() / 1_000, ...entry });
  const recording = directory === null ? null : await startRecording(page, `${directory}/${name}`, scale);

  // Closing any debugging session on the page switches off its virtual authenticator, so this one stays open.
  const stills = directory === null ? null : await page.context().newCDPSession(page);

  const pointAt = async (control: Locator, label: string): Promise<{ x: number; y: number }> => {
    await control.scrollIntoViewIfNeeded();
    const box = await control.boundingBox();
    assert(box !== null, `${label} isn't on the page`);
    const spot = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.move(spot.x, spot.y);
    note({ kind: "point", label, ...spot });
    await sleep(REST_MS);
    return spot;
  };
  const press = async (control: Locator, label: string): Promise<void> => {
    const spot = await pointAt(control, label);
    note({ kind: "press", label, ...spot });
    await page.mouse.click(spot.x, spot.y, { delay: 60 });
  };

  return {
    mark: (label) => void note({ kind: "mark", label }),
    press,
    async type(field, text, label) {
      await press(field, label);
      note({ kind: "type", label });
      await field.pressSequentially(text, { delay: KEY_MS });
    },
    async still(label) {
      if (stills === null) return;
      note({ kind: "still", label });
      const clip = await page.evaluate(() => ({ x: scrollX, y: scrollY, width: innerWidth, height: innerHeight }));
      const { data } = await stills.send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale: STILL_SCALE } });
      writeFileSync(`${directory}/${name}/${label}.png`, Buffer.from(data, "base64"));
    },
    async stop() {
      const frames = await recording?.();
      if (frames) writeFileSync(`${directory}/${name}/recording.json`, JSON.stringify({ width: WIDTH, height: HEIGHT, scale, log, frames }));
    },
  };
}

interface Frame {
  file: string;
  at: number;
}

async function startRecording(page: Page, directory: string, scale: number): Promise<() => Promise<Frame[]>> {
  mkdirSync(directory, { recursive: true });
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const frames: Frame[] = [];
  const writes: Promise<void>[] = [];
  let stopped = false;
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    if (stopped) return;
    const file = `${String(frames.length).padStart(6, "0")}.jpg`;
    frames.push({ file, at: metadata.timestamp ?? Date.now() / 1_000 });
    writes.push(writeFile(`${directory}/${file}`, Buffer.from(data, "base64")));
    cdp.send("Page.screencastFrameAck", { sessionId }).catch((error: unknown) => {
      if (!stopped) console.error(`a frame wasn't acknowledged: ${error instanceof Error ? error.message : String(error)}`);
    });
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: WIDTH * scale, maxHeight: HEIGHT * scale, everyNthFrame: 1 });
  return async () => {
    stopped = true;
    await cdp.send("Page.stopScreencast");
    await Promise.all(writes);
    return frames;
  };
}
