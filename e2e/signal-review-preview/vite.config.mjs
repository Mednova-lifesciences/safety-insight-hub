import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import path from "node:path";
export default defineConfig({
  root: path.resolve("e2e/signal-review-preview"),
  plugins: [react(), tailwind()],
  resolve: { alias: { "@": path.resolve("src") } },
  define: {
    "import.meta.env.VITE_PV_API_BASE_URL": JSON.stringify(""),
    "import.meta.env.VITE_SUPABASE_URL": JSON.stringify("https://signal-ui.invalid"),
    "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify("sb_publishable_ui_preview"),
  },
  server: { host: "127.0.0.1", port: 5173, strictPort: true, fs: { allow: [path.resolve(".")] } },
});
