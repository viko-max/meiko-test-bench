import { useCallback, useEffect, useState } from "react";
import { THEME_MEDIA_QUERY, THEME_STORAGE_KEY, type ThemeMode } from "../constants";
import { colorSchemeFor, parseThemeMode, resolveTheme, type ResolvedTheme } from "./model";

export interface UseThemeResult {
  /** 当前选择的状态：跟随系统、浅色或深色。 */
  mode: ThemeMode;
  /** 实际生效的主题。 */
  resolved: ResolvedTheme;
  /** 切换状态，同时写入本地存储。 */
  setMode: (mode: ThemeMode) => void;
}

/** 根元素的 data-theme 属性名，值是实际生效的主题。 */
const THEME_ATTRIBUTE = "data-theme";

/**
 * 主题状态：从本地存储读出上次的选择，跟随系统时监听系统偏好的变化，
 * 并把结果同步到根元素的 color-scheme 和 data-theme 上。
 */
export function useTheme(): UseThemeResult {
  const [mode, setModeState] = useState<ThemeMode>(() =>
    parseThemeMode(window.localStorage.getItem(THEME_STORAGE_KEY)),
  );
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(
    () => window.matchMedia(THEME_MEDIA_QUERY).matches,
  );

  useEffect(() => {
    const media = window.matchMedia(THEME_MEDIA_QUERY);
    const onChange = (): void => setSystemPrefersDark(media.matches);
    // 初始化和订阅之间系统偏好可能已经变了，这里再读一次。
    onChange();
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  const resolved = resolveTheme(mode, systemPrefersDark);

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("color-scheme", colorSchemeFor(mode));
    root.setAttribute(THEME_ATTRIBUTE, resolved);
  }, [mode, resolved]);

  const setMode = useCallback((next: ThemeMode): void => {
    window.localStorage.setItem(THEME_STORAGE_KEY, next);
    setModeState(next);
  }, []);

  return { mode, resolved, setMode };
}
