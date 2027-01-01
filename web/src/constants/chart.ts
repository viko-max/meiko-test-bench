/**
 * 图表常量：配色（浅色、深色各一套）与尺寸动效，给里程碑 1 的三种图表
 * （两种模式的得分对比、按学科的得分、token 用量）使用。
 * 颜色取自 antd 的默认色板，和界面的浅色/深色主题（跟随系统）配套；
 * 图表组件从这里取值，不写颜色字符串和魔法数字。
 */

// ---------- 浅色主题配色 ----------
/** 浅色主题下「纯文本模式」柱条的颜色：antd 默认主色（colorPrimary）。 */
export const CHART_COLOR_WITHOUT_TOOL_LIGHT = "#1677ff";
/** 浅色主题下「工具模式」柱条的颜色：antd 默认成功色（colorSuccess）。 */
export const CHART_COLOR_WITH_TOOL_LIGHT = "#52c41a";
/** 浅色主题下坐标轴与图例文字的颜色：antd 默认主文字色。 */
export const CHART_TEXT_COLOR_LIGHT = "rgba(0, 0, 0, 0.88)";
/** 浅色主题下网格分割线的颜色：与全局样式的 hairline（styles.css）同强度。 */
export const CHART_SPLIT_LINE_COLOR_LIGHT = "rgba(0, 0, 0, 0.12)";

// ---------- 深色主题配色 ----------
/** 深色主题下「纯文本模式」柱条的颜色：antd 深色色板的主色。 */
export const CHART_COLOR_WITHOUT_TOOL_DARK = "#1668dc";
/** 深色主题下「工具模式」柱条的颜色：antd 深色色板的成功色。 */
export const CHART_COLOR_WITH_TOOL_DARK = "#49aa19";
/** 深色主题下坐标轴与图例文字的颜色：antd 深色主文字色。 */
export const CHART_TEXT_COLOR_DARK = "rgba(255, 255, 255, 0.85)";
/** 深色主题下网格分割线的颜色：与全局样式的 hairline（styles.css）同强度。 */
export const CHART_SPLIT_LINE_COLOR_DARK = "rgba(255, 255, 255, 0.14)";

// ---------- 尺寸与动效 ----------
/** 分组柱的柱宽（像素）：两种模式并排时，390px 窄屏下也放得下、看得清。 */
export const CHART_BAR_WIDTH_PX = 28;
/** 同一系列两根柱之间的间距（ECharts barGap 默认值，显式化便于统一调整）。 */
export const CHART_BAR_GAP = "30%";
/** 类目之间的间距（ECharts barCategoryGap 默认值，显式化便于统一调整）。 */
export const CHART_BAR_CATEGORY_GAP = "20%";
/** 坐标轴标签的字号（像素）：与紧凑布局的小号文字一致。 */
export const CHART_AXIS_LABEL_FONT_SIZE_PX = 12;
/** 图例的位置：贴着图表顶部，不挤占绘图区。 */
export const CHART_LEGEND_POSITION = "top";
/** 图表过渡动画的时长（毫秒）：与 antd 的常规动效时长一致，切换筛选不拖沓。 */
export const CHART_ANIMATION_DURATION_MS = 200;
/** 图表的最小高度（像素）：保证 390px 窄屏下依然可读（里程碑 1 的验收项）。 */
export const CHART_MIN_HEIGHT_PX = 240;

// ---------- 空状态 ----------
/** 图表没有可绘制数据时的占位文字。 */
export const CHART_EMPTY_TEXT = "还没有可用于绘图的数据";
