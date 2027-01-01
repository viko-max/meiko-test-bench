/**
 * 布局常量：断点与分页。
 * 间距不在这里定义：页面级间距由 styles.css 的自定义属性（--content-padding 等）
 * 定义，组件间距交给 antd 的主题 token，两处都不要在组件里重复。
 */

/** 窄屏断点（像素）：窄于它时表格改卡片、图表自适应宽度（spec 4.5）；与 antd 布局栅格的 md 断点一致。 */
export const NARROW_LAYOUT_MAX_WIDTH_PX = 768;

/** 数据表默认每页行数：紧凑行高下翻页不频繁，一屏也放得下表头和筛选。 */
export const TABLE_PAGE_SIZE = 20;
