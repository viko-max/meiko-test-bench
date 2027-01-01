import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { App, createQueryClient } from "./App";
import { readStartupToken } from "./api/token";
import "./styles.css";

const container = document.getElementById("root");
if (container === null) {
  throw new Error("index.html 里缺少 #root 元素，页面没有地方可以挂载。");
}

// 令牌由本机服务放在地址片段里（#token=…）；这里读一次，之后以属性的形式往下传。
createRoot(container).render(
  <StrictMode>
    <BrowserRouter>
      <App token={readStartupToken(window.location.hash)} queryClient={createQueryClient()} />
    </BrowserRouter>
  </StrictMode>,
);
