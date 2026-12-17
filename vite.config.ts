import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const repository = process.env.GITHUB_REPOSITORY?.split("/")[1];
const base = repository?.endsWith(".github.io") ? "/" : repository ? `/${repository}/` : "/";

export default defineConfig({
  base: process.env.GITHUB_PAGES === "true" ? base : "/",
  plugins: [react()],
});
