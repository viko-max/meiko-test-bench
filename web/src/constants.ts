/**
 * 网页端所有可变的值只在这里定义一次；组件和测试通过这里取值。
 */

/** 应用名，显示在顶栏和页面标题上。 */
export const APP_NAME = "Meiko Test-Bench";

/** 首页路径，也是路由里唯一的一条。 */
export const HOME_PATH = "/";

/** 主题的三种状态：跟随系统、浅色、深色。 */
export const THEME_MODES = ["system", "light", "dark"] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

/** 默认主题：跟随系统。 */
export const DEFAULT_THEME_MODE: ThemeMode = "system";

/** 主题状态的本地存储键。 */
export const THEME_STORAGE_KEY = "meiko-test-bench.theme";

/** 跟随系统时用来询问系统是否偏好深色的媒体查询。 */
export const THEME_MEDIA_QUERY = "(prefers-color-scheme: dark)";

/** 查询失败后自动重试的次数，以及每次重试前的间隔（毫秒）。 */
export const QUERY_RETRY_COUNT = 2;
export const QUERY_RETRY_DELAY_MS = 1000;

/** 吉祥物图片的边长（像素），和图片本身的尺寸一致。 */
export const MASCOT_SIZE_PX = 64;

/** 界面上的全部中文文字。 */
export const TEXT = {
  common: {
    loading: "正在连接本机服务…",
  },
  theme: {
    /** 主题切换控件的可读名称。 */
    label: "主题",
    modes: {
      system: "跟随系统",
      light: "浅色",
      dark: "深色",
    },
  },
  exit: {
    button: "退出",
    confirmTitle: "确定要退出本机服务吗？",
    confirmDescription: "退出后这个页面会失去与本机服务的连接。需要再次使用时，回到终端重新启动。",
    confirmOk: "确定退出",
    confirmCancel: "取消",
    failed: "退出失败",
  },
  exitNotice: {
    title: "本机服务已退出，可以关闭此页面。",
    description: "需要再次使用时，回到终端重新启动。",
  },
  home: {
    title: "还没有运行",
    // 只说现在有的：里程碑 0 的网页端显示不了运行列表和成绩，不能承诺现在没有的功能。
    description: "网页端的第一版只显示版本和数据目录这些基本信息；运行列表和成绩报告会在后续版本加入。",
    mascotAlt: "Meiko 吉祥物",
    versionLabel: "版本",
    dataDirLabel: "数据目录",
  },
  errors: {
    retry: "重试",
    missingToken: {
      title: "缺少启动令牌",
      description: "这个页面要通过本机服务给出的访问地址打开，地址末尾带有启动令牌。请回到终端，重新打开服务给出的地址。",
    },
    unauthorized: {
      title: "未授权",
      description: "启动令牌缺失或不正确。请回到终端，重新打开服务给出的访问地址。",
    },
    unreachable: {
      title: "连不上本机服务",
      description: "本机服务可能已经退出，或者没有在监听。请回到终端确认服务仍在运行，然后点「重试」。",
    },
    other: {
      title: "加载失败",
      description: "本机服务返回了意料之外的结果。请点「重试」；如果仍然失败，回到终端查看服务的输出。",
    },
  },
} as const;
