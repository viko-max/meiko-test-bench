import { QueryClient } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { HOME_PATH, TEXT, THEME_STORAGE_KEY } from "./constants";

type FetchMock = ReturnType<typeof vi.fn<(input: string, init?: RequestInit) => Promise<Response>>>;

/** antd 会给两个汉字的按钮文案自动插入空格（「退 出」），按可访问名称匹配时允许中间有空白。 */
const buttonName = (text: string): RegExp => new RegExp(`^${text.split("").join("\\s?")}$`);

const EXIT_URL = "/api/v1/exit";

let fetchMock: FetchMock;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** 只看发往退出接口的调用；首页自己还会去请求 meta。 */
function exitCalls() {
  return fetchMock.mock.calls.filter(([url]) => url === EXIT_URL);
}

function renderApp(token: string | null = "secret") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter initialEntries={[HOME_PATH]}>
      <App token={token} queryClient={queryClient} />
    </MemoryRouter>,
  );
}

async function clickExitAndOpenConfirm(): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: buttonName(TEXT.exit.button) }));
  await screen.findByText(TEXT.exit.confirmTitle);
}

beforeEach(() => {
  window.localStorage.clear();
  fetchMock = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("顶栏", () => {
  it("显示应用名，主题默认是跟随系统", () => {
    renderApp();

    expect(screen.getByText("Meiko Test-Bench")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: TEXT.theme.modes.system })).toBeChecked();
    expect(document.documentElement).toHaveAttribute("data-theme", "light");
  });

  it("切换主题会调用设置：写入本地存储并更新根元素", () => {
    renderApp();

    fireEvent.click(screen.getByRole("radio", { name: TEXT.theme.modes.dark }));
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    expect(document.documentElement.style.getPropertyValue("color-scheme")).toBe("dark");
    expect(screen.getByRole("radio", { name: TEXT.theme.modes.dark })).toBeChecked();

    fireEvent.click(screen.getByRole("radio", { name: TEXT.theme.modes.light }));
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    expect(document.documentElement).toHaveAttribute("data-theme", "light");
  });

  it("主题切换的三个选项都是中文", () => {
    renderApp();
    for (const label of ["跟随系统", "浅色", "深色"]) {
      expect(screen.getByRole("radio", { name: label })).toBeInTheDocument();
    }
  });
});

describe("退出", () => {
  it("点退出后先弹出中文确认框，此时不发请求", async () => {
    renderApp();

    await clickExitAndOpenConfirm();

    expect(screen.getByText(TEXT.exit.confirmTitle)).toBeInTheDocument();
    expect(screen.getByText(TEXT.exit.confirmDescription)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: TEXT.exit.confirmOk })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: buttonName(TEXT.exit.confirmCancel) })).toBeInTheDocument();
    expect(exitCalls()).toHaveLength(0);
  });

  it("确认后向退出接口发出带令牌头的 POST，然后整页换成退出说明", async () => {
    // 每次调用都要给一个新的 Response：同一个对象的 body 只能读一次。
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse({ exiting: true })));
    renderApp("secret-token");

    await clickExitAndOpenConfirm();
    fireEvent.click(screen.getByRole("button", { name: TEXT.exit.confirmOk }));

    await waitFor(() => expect(screen.getByText(TEXT.exitNotice.title)).toBeInTheDocument());

    const calls = exitCalls();
    expect(calls).toHaveLength(1);
    const [url, init] = calls[0] ?? [];
    expect(url).toBe(EXIT_URL);
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({ "x-meiko-token": "secret-token" });
    expect(init?.body).toBeUndefined();

    // 整页替换：顶栏和首页都不在了
    expect(screen.queryByText("Meiko Test-Bench")).not.toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
  });

  it("取消时不发请求，页面保持原样", async () => {
    renderApp();

    await clickExitAndOpenConfirm();
    fireEvent.click(screen.getByRole("button", { name: buttonName(TEXT.exit.confirmCancel) }));

    expect(exitCalls()).toHaveLength(0);
    expect(screen.getByText("Meiko Test-Bench")).toBeInTheDocument();
    expect(screen.queryByText(TEXT.exitNotice.title)).not.toBeInTheDocument();
  });

  it("退出失败时显示中文错误，页面保留", async () => {
    fetchMock.mockImplementation((_input, init) => {
      if (init?.method === "POST") return Promise.reject(new TypeError("Failed to fetch"));
      return Promise.resolve(jsonResponse({ version: "0.1.0", enabledFeatures: [], dataDir: "C:\\data", offlineDemo: false }));
    });
    renderApp();

    await clickExitAndOpenConfirm();
    fireEvent.click(screen.getByRole("button", { name: TEXT.exit.confirmOk }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(TEXT.exit.failed);
    expect(alert).toHaveTextContent(TEXT.errors.unreachable.title);
    expect(screen.getByText("Meiko Test-Bench")).toBeInTheDocument();
    expect(screen.queryByText(TEXT.exitNotice.title)).not.toBeInTheDocument();
  });

  it("退出接口回 401 时显示未授权说明，说明里不附带重复的话", async () => {
    fetchMock.mockImplementation((url) =>
      Promise.resolve(
        url === EXIT_URL
          ? jsonResponse({ error: "unauthorized", message: "未授权：启动令牌缺失或不正确" }, 401)
          : jsonResponse({ version: "0.1.0", enabledFeatures: [], dataDir: "C:\\data", offlineDemo: false }),
      ),
    );
    renderApp("wrong");

    await clickExitAndOpenConfirm();
    fireEvent.click(screen.getByRole("button", { name: TEXT.exit.confirmOk }));

    // 顶栏的提示是「退出失败：<标题>」加说明；说明本身已经写了令牌缺失或不正确，不再附带服务端那句
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(
      `${TEXT.exit.failed}：${TEXT.errors.unauthorized.title}${TEXT.errors.unauthorized.description}`,
    );
  });
});
