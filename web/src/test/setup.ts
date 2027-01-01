import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// antd 的响应式观察会调用 window.matchMedia；happy-dom 的实现不够用，这里放一个最小的假实现。
// 单个测试需要控制媒体查询结果时，可以再覆盖 window.matchMedia。
Object.defineProperty(window, "matchMedia", {
  configurable: true,
  writable: true,
  value: (query: string): MediaQueryList => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }),
});

// Vitest 不打开 globals，Testing Library 不会自动卸载，这里统一在每个测试后清理。
afterEach(() => {
  cleanup();
});
