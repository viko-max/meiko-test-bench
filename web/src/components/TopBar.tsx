import { Alert, Button, Popconfirm, Segmented } from "antd";
import { useState } from "react";
import { requestExit } from "../api/client";
import { APP_NAME, TEXT, THEME_MODES, type ThemeMode } from "../constants";
import { describeError } from "./ErrorState";

export interface TopBarProps {
  /** 启动令牌；没有时为 null，此时退出会被本机服务拒绝并显示未授权说明。 */
  token: string | null;
  theme: {
    mode: ThemeMode;
    setMode: (mode: ThemeMode) => void;
  };
  /** 退出接口应答后调用，由应用层把整页换成退出说明。 */
  onExited: () => void;
}

const THEME_OPTIONS = THEME_MODES.map((mode) => ({ value: mode, label: TEXT.theme.modes[mode] }));

export function TopBar({ token, theme, onExited }: TopBarProps) {
  const [exiting, setExiting] = useState(false);
  const [exitError, setExitError] = useState<{ title: string; description: string } | null>(null);

  const handleConfirm = async (): Promise<void> => {
    setExiting(true);
    setExitError(null);
    try {
      await requestExit(token ?? "");
      onExited();
    } catch (error) {
      setExitError(describeError(error));
    } finally {
      setExiting(false);
    }
  };

  return (
    <header className="top-bar">
      <div className="top-bar-inner">
        <span className="app-name">{APP_NAME}</span>
        <div className="top-bar-actions">
          <Segmented<ThemeMode>
            aria-label={TEXT.theme.label}
            name="theme"
            options={THEME_OPTIONS}
            value={theme.mode}
            onChange={theme.setMode}
          />
          <Popconfirm
            title={TEXT.exit.confirmTitle}
            description={TEXT.exit.confirmDescription}
            okText={TEXT.exit.confirmOk}
            cancelText={TEXT.exit.confirmCancel}
            okButtonProps={{ danger: true }}
            onConfirm={() => void handleConfirm()}
          >
            <Button danger loading={exiting}>
              {TEXT.exit.button}
            </Button>
          </Popconfirm>
        </div>
        {exitError && (
          <Alert
            className="top-bar-error"
            type="error"
            showIcon
            title={`${TEXT.exit.failed}：${exitError.title}`}
            description={exitError.description}
          />
        )}
      </div>
    </header>
  );
}
