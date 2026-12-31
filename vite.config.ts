import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";

// Require explicit Pages variables so a preview cannot inherit the repository's .env.
if (process.env.CF_PAGES === "1" && process.env.CF_PAGES_BRANCH !== "main") {
  const staging = "uungawafzcjgbtyxirgs";
  if (
    process.env.VITE_SUPABASE_PROJECT_ID !== staging ||
    process.env.VITE_SUPABASE_URL !== `https://${staging}.supabase.co` ||
    !process.env.VITE_SUPABASE_PUBLISHABLE_KEY?.startsWith("sb_publishable_")
  ) {
    throw new Error("Cloudflare Preview requires explicit staging Supabase settings.");
  }
}

export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
    hmr: {
      overlay: false,
    },
  },
  plugins: [react(), mode === "development" && componentTagger()].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
}));
