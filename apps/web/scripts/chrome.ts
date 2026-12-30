import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

/** What the lookup reads from the machine, passed in so each platform can be tested on any other. */
export interface Machine {
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
  home: string;
  exists: (path: string) => boolean;
}

const HERE: Machine = { platform: process.platform, env: process.env, home: homedir(), exists: existsSync };

const MAC = ["Google Chrome.app/Contents/MacOS/Google Chrome", "Chromium.app/Contents/MacOS/Chromium", "Microsoft Edge.app/Contents/MacOS/Microsoft Edge"];
const WINDOWS = ["Google\\Chrome\\Application\\chrome.exe", "Chromium\\Application\\chrome.exe", "Microsoft\\Edge\\Application\\msedge.exe"];
const LINUX = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"];

function candidates({ platform, env, home }: Machine): string[] {
  if (platform === "darwin") return MAC.flatMap((app) => [`/Applications/${app}`, `${home}/Applications/${app}`]);
  if (platform === "win32") {
    const roots = [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter((root): root is string => Boolean(root));
    return WINDOWS.flatMap((app) => roots.map((root) => `${root}\\${app}`));
  }
  const directories = [...(env.PATH ?? "").split(delimiter).filter(Boolean), "/usr/bin", "/usr/local/bin", "/snap/bin"];
  return [...LINUX.flatMap((name) => directories.map((directory) => join(directory, name))), "/opt/google/chrome/chrome"];
}

/** Chrome, Chromium or Edge from CHROME_PATH or its usual install place, or null when there's none. A CHROME_PATH with nothing at it is an error. */
export function findChrome(machine: Machine = HERE): string | null {
  const named = machine.env.CHROME_PATH;
  if (named) {
    if (!machine.exists(named)) throw new Error(`CHROME_PATH is ${named}, and there's nothing there`);
    return named;
  }
  return candidates(machine).find((path) => machine.exists(path)) ?? null;
}
