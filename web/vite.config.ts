import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
// 带 .ts 扩展名：Vite 将来默认的配置加载方式（configLoader: 'native'）要求配置文件里的相对导入写全扩展名。
import { API_ROOT, DEV_PROXY_TARGET_ENV } from "../src/shared/api/protocol.ts";

/**
 * 网页端只允许引用共享接口契约；这个别名和 tsconfig.json 里的 paths 指向同一处。
 * 用 node:path 从本文件的位置推出来，不用 `new URL("…", import.meta.url)`：
 * Vite 对那种写法有专门的资源地址改写，这个文件被测试当普通模块导入时会被改坏。
 */
const sharedApiDir = resolve(dirname(fileURLToPath(import.meta.url)), "../src/shared/api");

/** npm run web:dev 会把本机服务地址放进这个环境变量；没有设置时（比如单独跑 npm run dev）不配代理。 */
const localServerOrigin = process.env[DEV_PROXY_TARGET_ENV];

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@shared": sharedApiDir,
    },
  },
  server: {
    // 开发时页面由 Vite 提供，接口请求转给本机服务。代理的键就是本机服务受令牌保护的路径根（同一个常量）。
    // changeOrigin 改写 Host 头：本机服务只接受 127.0.0.1:<端口> 或 localhost:<端口>，不改写的话 Host 还是 Vite 的地址和端口，会被拒绝。
    ...(localServerOrigin
      ? { proxy: { [API_ROOT]: { target: localServerOrigin, changeOrigin: true } } }
      : {}),
  },
});
