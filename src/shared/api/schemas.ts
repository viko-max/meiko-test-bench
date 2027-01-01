import { z } from "zod";

// ---------- 共享基础 ----------
/** 绝对路径字符串（Windows 盘符或 POSIX 根）；只做格式校验，不触碰文件系统。 */
export const AbsolutePathSchema = z
  .string()
  .regex(/^(?:[A-Za-z]:[\\/]|[\\/])/, "必须是绝对路径");
export type AbsolutePath = z.infer<typeof AbsolutePathSchema>;

// ---------- GET /api/v1/meta ----------
export const MetaResponseSchema = z
  .object({
    /** 应用版本，取自根 package.json 的 version。 */
    version: z.string().min(1),
    /** 已开放的功能清单；里程碑 0 为空数组。 */
    enabledFeatures: z.array(z.string().min(1)),
    /** 数据目录的绝对路径。 */
    dataDir: AbsolutePathSchema,
    /** 是否处于离线演示模式；里程碑 0 为 false。 */
    offlineDemo: z.boolean(),
  })
  .strict();
export type MetaResponse = z.infer<typeof MetaResponseSchema>;

// ---------- 统一错误响应 ----------
export const ApiErrorCodeSchema = z.enum([
  "bad_request",
  "unauthorized",
  "forbidden",
  "not_found",
  "method_not_allowed",
  "conflict",
  "internal",
]);
export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>;

/** 各错误码的中文兜底说明；服务端未返回约定错误体时供网页端直接展示。 */
export const DEFAULT_ERROR_MESSAGES: Readonly<Record<ApiErrorCode, string>> = Object.freeze({
  bad_request: "请求格式不正确",
  unauthorized: "未授权：启动令牌缺失或不正确",
  forbidden: "禁止访问该接口",
  not_found: "请求的资源不存在",
  method_not_allowed: "不支持该请求方法",
  conflict: "请求与当前状态冲突",
  internal: "本机服务内部错误",
});

export const ApiErrorResponseSchema = z
  .object({
    /** 错误码，供网页端分支判断。 */
    error: ApiErrorCodeSchema,
    /** 中文说明，可直接展示给使用者。 */
    message: z.string().min(1),
  })
  .strict();
export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;

// ---------- POST /api/v1/exit ----------
export const ExitResponseSchema = z
  .object({
    /** 服务已接受退出请求。 */
    exiting: z.literal(true),
  })
  .strict();
export type ExitResponse = z.infer<typeof ExitResponseSchema>;
