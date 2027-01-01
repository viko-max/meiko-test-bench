import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ConfigProvider, theme } from "antd";
import zhCN from "antd/locale/zh_CN";
import { useState } from "react";
import { Route, Routes } from "react-router";
import { isUnauthorizedError } from "@shared/client";
import { ExitNotice } from "./components/ExitNotice";
import { TopBar } from "./components/TopBar";
import { HOME_PATH, QUERY_RETRY_COUNT, QUERY_RETRY_DELAY_MS } from "./constants";
import { HomePage } from "./pages/HomePage";
import { useTheme } from "./theme/useTheme";

/** 应用的 QueryClient：查询失败按常量自动重试；未授权重试也没有用，不重试。 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: (failureCount, error) => !isUnauthorizedError(error) && failureCount < QUERY_RETRY_COUNT,
        retryDelay: QUERY_RETRY_DELAY_MS,
      },
    },
  });
}

export interface AppProps {
  /** 启动令牌；没有时为 null，首页不发请求。 */
  token: string | null;
  queryClient: QueryClient;
}

/** 应用外壳。要放在路由器里使用：入口用 BrowserRouter，测试用 MemoryRouter。 */
export function App({ token, queryClient }: AppProps) {
  return (
    <QueryClientProvider client={queryClient}>
      <AppShell token={token} />
    </QueryClientProvider>
  );
}

function AppShell({ token }: { token: string | null }) {
  const themeState = useTheme();
  // 服务退出后整页换成退出说明，顶栏和内容区都不再显示。
  const [exited, setExited] = useState(false);

  const colorAlgorithm = themeState.resolved === "dark" ? theme.darkAlgorithm : theme.defaultAlgorithm;

  return (
    <ConfigProvider
      locale={zhCN}
      theme={{ algorithm: [colorAlgorithm, theme.compactAlgorithm] }}
    >
      {exited ? (
        <ExitNotice />
      ) : (
        <div className="app">
          <TopBar
            token={token}
            theme={{ mode: themeState.mode, setMode: themeState.setMode }}
            onExited={() => setExited(true)}
          />
          <main className="content">
            {/* 令牌放在地址片段里，应用内不做会改写地址的导航，所以只有这一条路由。 */}
            <Routes>
              <Route path={HOME_PATH} element={<HomePage token={token} />} />
            </Routes>
          </main>
        </div>
      )}
    </ConfigProvider>
  );
}
