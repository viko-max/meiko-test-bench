import { DEFAULT_THEME_MODE, THEME_MODES, type ThemeMode } from "../constants";

/** 手动选择后的主题，或者跟随系统时解析出来的主题。 */
export type ResolvedTheme = Exclude<ThemeMode, "system">;

/** 跟随系统时采用系统偏好；手动选择时不看系统偏好。 */
export function resolveTheme(mode: ThemeMode, systemPrefersDark: boolean): ResolvedTheme {
  if (mode === "system") return systemPrefersDark ? "dark" : "light";
  return mode;
}

/** 根元素的 color-scheme 取值：跟随系统时两种都声明，否则只声明对应的那种。 */
export function colorSchemeFor(mode: ThemeMode): "light dark" | ResolvedTheme {
  return mode === "system" ? "light dark" : mode;
}

/** 本地存储里的值缺失或不合法时回退到默认值。 */
export function parseThemeMode(value: string | null): ThemeMode {
  return THEME_MODES.find((mode) => mode === value) ?? DEFAULT_THEME_MODE;
}
