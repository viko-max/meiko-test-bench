import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { THEME_STORAGE_KEY } from "../constants";
import { useTheme } from "./useTheme";

/**
 * 可控制的 matchMedia 假实现：能修改 matches，并通过 setMatches 触发监听器。
 * 钩子会在挂载时再调用一次 window.matchMedia，所以每次都返回同一个对象。
 */
function installMatchMedia(matches: boolean): { setMatches: (next: boolean) => void } {
  const listeners = new Set<(event: Event) => void>();
  // 保持可写，setMatches 要改它；只在交给 window.matchMedia 时断言成 MediaQueryList。
  const mql = {
    matches,
    media: "(prefers-color-scheme: dark)",
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => {
      listeners.add(typeof listener === "function" ? listener : (event) => listener.handleEvent(event));
    },
    removeEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => {
      listeners.delete(typeof listener === "function" ? listener : (event) => listener.handleEvent(event));
    },
    dispatchEvent: () => false,
  };
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (): MediaQueryList => mql as unknown as MediaQueryList,
  });
  return {
    setMatches(next: boolean) {
      mql.matches = next;
      for (const listener of listeners) listener(new Event("change"));
    },
  };
}

function Harness() {
  const theme = useTheme();
  return (
    <div>
      <output data-testid="mode">{theme.mode}</output>
      <output data-testid="resolved">{theme.resolved}</output>
      <button onClick={() => theme.setMode("light")}>设为浅色</button>
      <button onClick={() => theme.setMode("dark")}>设为深色</button>
      <button onClick={() => theme.setMode("system")}>设为跟随系统</button>
    </div>
  );
}

const root = () => document.documentElement;

beforeEach(() => {
  window.localStorage.clear();
  root().removeAttribute("style");
  root().removeAttribute("data-theme");
});

describe("useTheme", () => {
  it("默认跟随系统，并在根元素上声明两种配色方案", () => {
    installMatchMedia(false);
    render(<Harness />);
    expect(screen.getByTestId("mode")).toHaveTextContent("system");
    expect(screen.getByTestId("resolved")).toHaveTextContent("light");
    expect(root().style.getPropertyValue("color-scheme")).toBe("light dark");
    expect(root()).toHaveAttribute("data-theme", "light");
  });

  it("切换后写入本地存储，根元素的 color-scheme 和 data-theme 跟着变", () => {
    installMatchMedia(false);
    render(<Harness />);

    fireEvent.click(screen.getByRole("button", { name: "设为深色" }));
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(root().style.getPropertyValue("color-scheme")).toBe("dark");
    expect(root()).toHaveAttribute("data-theme", "dark");
    expect(screen.getByTestId("resolved")).toHaveTextContent("dark");

    fireEvent.click(screen.getByRole("button", { name: "设为浅色" }));
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    expect(root().style.getPropertyValue("color-scheme")).toBe("light");
    expect(root()).toHaveAttribute("data-theme", "light");

    fireEvent.click(screen.getByRole("button", { name: "设为跟随系统" }));
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("system");
    expect(root().style.getPropertyValue("color-scheme")).toBe("light dark");
    expect(root()).toHaveAttribute("data-theme", "light");
  });

  it("跟随系统时系统偏好变化会生效", () => {
    const media = installMatchMedia(false);
    render(<Harness />);

    act(() => media.setMatches(true));
    expect(screen.getByTestId("resolved")).toHaveTextContent("dark");
    expect(root()).toHaveAttribute("data-theme", "dark");
    expect(root().style.getPropertyValue("color-scheme")).toBe("light dark");

    act(() => media.setMatches(false));
    expect(root()).toHaveAttribute("data-theme", "light");
  });

  it("手动选择后不再跟随系统偏好", () => {
    const media = installMatchMedia(false);
    render(<Harness />);

    fireEvent.click(screen.getByRole("button", { name: "设为浅色" }));
    act(() => media.setMatches(true));
    expect(screen.getByTestId("resolved")).toHaveTextContent("light");
    expect(root()).toHaveAttribute("data-theme", "light");
  });

  it("启动时读本地存储里的值，不合法时回退到跟随系统", () => {
    installMatchMedia(false);
    window.localStorage.setItem(THEME_STORAGE_KEY, "dark");
    const first = render(<Harness />);
    expect(screen.getByTestId("mode")).toHaveTextContent("dark");
    expect(root()).toHaveAttribute("data-theme", "dark");
    first.unmount();

    window.localStorage.setItem(THEME_STORAGE_KEY, "blue");
    render(<Harness />);
    expect(screen.getByTestId("mode")).toHaveTextContent("system");
  });

  it("卸载后不再监听系统偏好", () => {
    const media = installMatchMedia(false);
    const { unmount } = render(<Harness />);
    unmount();
    expect(() => media.setMatches(true)).not.toThrow();
    expect(root()).toHaveAttribute("data-theme", "light");
  });
});
