import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { docsPlugin } from "./docs-plugin.ts";
import { recordsPlugin } from "./records-plugin.ts";

export default defineConfig({
  plugins: [react(), docsPlugin(), recordsPlugin()],
  server: { port: 5173, strictPort: true, fs: { allow: ["../.."] } },
  build: {
    target: "es2022",
    sourcemap: false,
    rolldownOptions: {
      output: {
        // The Stellar SDK's generated XDR types are most of its 595 KB, so they get a chunk of their own, with
        // what they import, that loads beside the rest of the SDK wherever it loads. StrKey keeps the small
        // chunk it had, with what it imports, so a page that needs only StrKey, such as /start, loads no more.
        codeSplitting: {
          groups: [
            { name: "strkey", test: /[\\/]@stellar[\\/]stellar-sdk[\\/]lib[\\/]esm[\\/]base[\\/]strkey\.js$/, priority: 2 },
            { name: "stellar-xdr", test: /[\\/]@stellar[\\/]stellar-sdk[\\/]lib[\\/]esm[\\/]xdr[\\/]/, priority: 1 },
          ],
        },
      },
    },
  },
});
