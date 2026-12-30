/** Gives the app's files the build variables Vite fills in, all unset, so Node can run them in a test. */
import { registerHooks } from "node:module";

registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (!url.includes("/apps/web/src/") || !loaded.source) return loaded;
    const source = typeof loaded.source === "string" ? loaded.source : new TextDecoder().decode(loaded.source);
    return source.includes("import.meta.env") ? { ...loaded, source: `import.meta.env = {}; ${source}` } : loaded;
  },
});
