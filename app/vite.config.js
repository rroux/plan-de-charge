import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  root: "client",
  plugins: [react()],
  build: { outDir: "../dist", emptyOutDir: true, chunkSizeWarningLimit: 700 },
  server: { port: 5174, proxy: { "/api": "http://127.0.0.1:3100" } },
});
