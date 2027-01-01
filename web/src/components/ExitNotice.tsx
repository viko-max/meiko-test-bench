import { Typography } from "antd";
import { TEXT } from "../constants";

/** 退出接口应答后的整页说明：本机服务已经退出，页面不再和它通信。 */
export function ExitNotice() {
  return (
    <section className="exit-notice">
      <h1>{TEXT.exitNotice.title}</h1>
      <Typography.Paragraph type="secondary">{TEXT.exitNotice.description}</Typography.Paragraph>
    </section>
  );
}
