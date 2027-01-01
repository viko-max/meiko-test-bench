/**
 * 数字、百分比和时间的显示格式，给运行列表、运行详情和图表共用。
 * 界面只有中文（spec 的决定 #12）；运行时间按本机时区显示。
 */

/** 数字显示的 locale；界面只有中文。 */
export const DISPLAY_LOCALE = "zh-CN";

/** 成绩与用量数字：最多 1 位小数、带千分位（终端的 metricNumber 同样取 1 位）。 */
export const NUMBER_DISPLAY_OPTIONS: Intl.NumberFormatOptions = { maximumFractionDigits: 1 };

/** 命中率、覆盖率等比例：按百分比显示，最多 1 位小数。 */
export const PERCENT_DISPLAY_OPTIONS: Intl.NumberFormatOptions = { style: "percent", maximumFractionDigits: 1 };

/** 运行的开始/结束时间：本机时区、24 小时制、显示到分钟。 */
export const DATE_TIME_DISPLAY_OPTIONS: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
};
