import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Dev-only proxy so `npm run dev` can talk to a local backend on :4000
// without needing VITE_API_URL set. Production builds ignore this.
// Libraries in a file of their own: they rarely change, so after an update the
// phone only fetches the app's own code again. Not for the offline copy, which
// has to be one file (scripts/build-offline-shell.mjs).
const vendor = (id) => (/node_modules\/(react|react-dom|scheduler|framer-motion|motion-dom|motion-utils|@material|@capacitor)\//.test(id) ? "vendor" : undefined);

export default defineConfig({
  plugins: [react()],
  build: process.env.FD_ONE_FILE ? {} : { rollupOptions: { output: { manualChunks: vendor } } },
  server: {
    proxy: {
      "/api": "http://localhost:4000",
    },
  },
});
