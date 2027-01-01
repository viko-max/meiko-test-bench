import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TEXT } from "../constants";
import { HomePage } from "./HomePage";

const META = {
  version: "0.1.0",
  enabledFeatures: [],
  dataDir: "C:\\Users\\meiko\\data",
  offlineDemo: false,
};

type FetchMock = ReturnType<typeof vi.fn<(input: string, init?: RequestInit) => Promise<Response>>>;

let fetchMock: FetchMock;

/** antd 会给两个汉字的按钮文案自动插入空格（「重 试」），按可访问名称匹配时允许中间有空白。 */
const buttonName = (text: string): RegExp => new RegExp(`^${text.split("").join("\\s?")}$`);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** 关掉自动重试，让失败立刻显示出来；应用里的重试次数由 QueryClient 的默认值决定。 */
function renderHomePage(token: string | null) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <HomePage token={token} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  fetchMock = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("HomePage", () => {
  it("有令牌且请求成功时显示版本、数据目录和「还没有运行」，吉祥物图片有可读的 alt", async () => {
    fetchMock.mockResolvedValue(jsonResponse(META));

    renderHomePage("secret");

    expect(await screen.findByText("0.1.0")).toBeInTheDocument();
    expect(screen.getByText(META.dataDir)).toBeInTheDocument();
    expect(screen.getByText(TEXT.home.title)).toBeInTheDocument();
    expect(screen.getByText(TEXT.home.description)).toBeInTheDocument();

    const image = screen.getByRole("img");
    expect(image.getAttribute("alt")).toMatch(/\S/);
    expect(image.getAttribute("src")).toContain("meiko-home.png");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("/api/v1/meta");
    expect(init?.headers).toEqual({ "x-meiko-token": "secret" });
  });

  it("没有令牌时显示缺少令牌的说明，且没有发出请求", () => {
    renderHomePage(null);

    expect(screen.getByText(TEXT.errors.missingToken.title)).toBeInTheDocument();
    // 直接显示说明，不把错误信息附在后面
    expect(screen.getByRole("alert").textContent).toBe(
      TEXT.errors.missingToken.title + TEXT.errors.missingToken.description,
    );
    expect(screen.queryByRole("button", { name: buttonName(TEXT.errors.retry) })).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("未授权时显示对应的说明，不附带服务端那句重复的话", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ error: "unauthorized", message: "未授权：启动令牌缺失或不正确" }, 401),
    );

    renderHomePage("wrong");

    expect(await screen.findByText(TEXT.errors.unauthorized.title)).toBeInTheDocument();
    expect(screen.getByRole("alert").textContent).toBe(
      TEXT.errors.unauthorized.title + TEXT.errors.unauthorized.description,
    );
    expect(screen.queryByRole("button", { name: buttonName(TEXT.errors.retry) })).not.toBeInTheDocument();
  });

  it("连不上本机服务时显示说明，点「重试」会重新请求", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    fetchMock.mockResolvedValueOnce(jsonResponse(META));

    renderHomePage("secret");

    expect(await screen.findByText(TEXT.errors.unreachable.title)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: buttonName(TEXT.errors.retry) }));

    expect(await screen.findByText("0.1.0")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("服务返回意料之外的内容时显示通用说明", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ version: "" }));

    renderHomePage("secret");

    expect(await screen.findByText(TEXT.errors.other.title)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("不符合接口约定");
  });
});
