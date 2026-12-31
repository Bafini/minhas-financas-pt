import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";

// Require explicit Pages variables so a preview cannot inherit the repository's .env.
const preview = process.env.CF_PAGES === "1" && process.env.CF_PAGES_BRANCH !== "main";
const staging = "uungawafzcjgbtyxirgs";
if (preview) {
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
  plugins: [
    react(),
    mode === "development" && componentTagger(),
    preview && {
      name: "pages-preview-isolation",
      transformIndexHtml(html: string) {
        return html
          .replace("<head>", `<head>
    <meta http-equiv="Content-Security-Policy" content="connect-src 'self' https://${staging}.supabase.co wss://${staging}.supabase.co">`)
          .replace("<title>", "<title>[TESTES] ")
          .replace("<body>", '<body><div style="background:#fde68a;color:#422006;text-align:center;padding:4px;font:600 13px system-ui">Ambiente de testes · Utilize apenas dados fictícios</div>');
      },
    },
  ].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
}));
