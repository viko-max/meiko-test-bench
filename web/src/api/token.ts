import { readTokenFragment } from "@shared/protocol";

/** 从地址片段（#token=…）里读出启动令牌；没有、为空或编码损坏时返回 null。 */
export function readStartupToken(hash: string): string | null {
  return readTokenFragment(hash);
}
