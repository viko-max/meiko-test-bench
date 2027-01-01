import { isUnauthorizedError } from "@shared/client";
import { Alert, Button } from "antd";
import { TEXT } from "../constants";

/** 首页没有启动令牌时用它表示失败原因。 */
export class MissingTokenError extends Error {
  constructor() {
    super(TEXT.errors.missingToken.title);
    this.name = new.target.name;
  }
}

export type ErrorKind = "missingToken" | "unauthorized" | "unreachable" | "other";

/** 把各种失败归成四类：缺少令牌、未授权、连不上本机服务、其他。 */
export function classifyError(error: unknown): ErrorKind {
  if (error instanceof MissingTokenError) return "missingToken";
  if (isUnauthorizedError(error)) return "unauthorized";
  // fetch 在网络层失败时抛出 TypeError（Failed to fetch / fetch failed）。
  if (error instanceof TypeError) return "unreachable";
  return "other";
}

/** 重试有可能恢复的类别；缺少令牌和未授权要重新打开带令牌的地址，重试没有用。 */
const RETRYABLE_KINDS: ReadonlySet<ErrorKind> = new Set<ErrorKind>(["unreachable", "other"]);

export function isRetryableKind(kind: ErrorKind): boolean {
  return RETRYABLE_KINDS.has(kind);
}

/** 把失败翻译成中文：说明是什么问题，以及怎么恢复。 */
export function describeError(error: unknown): { title: string; description: string } {
  const kind = classifyError(error);
  const copy = TEXT.errors[kind];
  // 缺少令牌、未授权、连不上本机服务：说明本身已经写了问题和恢复办法，直接显示。
  if (kind !== "other") return copy;
  // 其他错误：服务端或共享请求封装给的说明都是中文，在这一类里才提供额外信息，附在后面。
  const detail = error instanceof Error ? error.message : "";
  return detail.length > 0 ? { ...copy, description: `${copy.description}（${detail}）` } : copy;
}

export interface ErrorStateProps {
  /** 任意失败；由 describeError 翻译成中文说明。 */
  error: unknown;
  /** 提供时显示「重试」按钮；缺少令牌和未授权不显示。 */
  onRetry?: () => void;
}

export function ErrorState({ error, onRetry }: ErrorStateProps) {
  const kind = classifyError(error);
  const { title, description } = describeError(error);
  return (
    <Alert
      type="error"
      showIcon
      title={title}
      description={description}
      action={onRetry && isRetryableKind(kind) ? <Button onClick={onRetry}>{TEXT.errors.retry}</Button> : undefined}
    />
  );
}
