import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

// The planning service (Python, api/server.py) runs on port 8000 during development.
// Set API_URL (e.g. http://127.0.0.1:8001) to point the proxy somewhere else.
const api = process.env.API_URL ?? "http://127.0.0.1:8000";
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "./src") } },
  base: "./",
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return;
          if (id.includes("react-markdown") || id.includes("remark-") || id.includes("mdast") || id.includes("micromark") || id.includes("hast") || id.includes("unist")) return "vendor-markdown";
          if (id.includes("react-day-picker") || id.includes("date-fns")) return "vendor-calendar";
          if (id.includes("d3-")) return "vendor-d3";
          if (id.includes("@tanstack")) return "vendor-tanstack";
          if (id.includes("radix-ui") || id.includes("lucide-react")) return "vendor-ui";
          if (id.includes("react-dom") || id.includes("/react/")) return "vendor-react";
        },
      },
    },
  },
  server: { host: true, port: 5173, strictPort: true, proxy: { "/api": api } },
  preview: { host: true, port: 4173, proxy: { "/api": api } },
});
