import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { docsPlugin } from "./docs-plugin.ts";

export default defineConfig({
  plugins: [react(), docsPlugin()],
  server: { port: 5173, strictPort: true, fs: { allow: ["../.."] } },
  build: { target: "es2022", sourcemap: false },
});
