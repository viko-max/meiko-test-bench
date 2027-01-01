import { fileURLToPath, URL } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** 网页端只允许引用共享接口契约；这个别名和 tsconfig.json 里的 paths 指向同一处。 */
const sharedApiDir = fileURLToPath(new URL("../src/shared/api", import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@shared": sharedApiDir,
    },
  },
});
