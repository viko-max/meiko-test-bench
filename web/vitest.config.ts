import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config.ts";

// 插件和 @shared 别名沿用 vite.config.ts，避免两处各写一遍后不一致。
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: "happy-dom",
      setupFiles: ["src/test/setup.ts"],
      include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    },
  }),
);
