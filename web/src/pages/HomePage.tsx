import { skipToken, useQuery } from "@tanstack/react-query";
import { Spin, Typography } from "antd";
import meikoHome from "../assets/meiko-home.png";
import { fetchMeta } from "../api/client";
import { ErrorState, MissingTokenError } from "../components/ErrorState";
import { MASCOT_SIZE_PX, TEXT } from "../constants";

/** meta 查询的缓存键。 */
const META_QUERY_KEY = ["meta"] as const;

export interface HomePageProps {
  /** 启动令牌；没有时为 null，此时不发请求。 */
  token: string | null;
}

/** 空状态页：没有运行时显示版本信息和数据目录，请求失败时显示中文说明。 */
export function HomePage({ token }: HomePageProps) {
  const metaQuery = useQuery({
    queryKey: META_QUERY_KEY,
    queryFn: token === null ? skipToken : ({ signal }) => fetchMeta(token, { signal }),
  });

  if (token === null) return <ErrorState error={new MissingTokenError()} />;
  if (metaQuery.isError) {
    return <ErrorState error={metaQuery.error} onRetry={() => void metaQuery.refetch()} />;
  }

  const meta = metaQuery.data;
  return (
    <section className="home">
      <img
        className="home-mascot"
        src={meikoHome}
        alt={TEXT.home.mascotAlt}
        width={MASCOT_SIZE_PX}
        height={MASCOT_SIZE_PX}
      />
      <h1 className="home-title">{TEXT.home.title}</h1>
      <p>{TEXT.home.description}</p>
      {meta === undefined ? (
        <div className="home-status" role="status">
          <Spin size="small" />
          <Typography.Text type="secondary">{TEXT.common.loading}</Typography.Text>
        </div>
      ) : (
        <dl className="home-meta">
          <dt>
            <Typography.Text type="secondary">{TEXT.home.versionLabel}</Typography.Text>
          </dt>
          <dd>{meta.version}</dd>
          <dt>
            <Typography.Text type="secondary">{TEXT.home.dataDirLabel}</Typography.Text>
          </dt>
          <dd className="home-meta-path">{meta.dataDir}</dd>
        </dl>
      )}
    </section>
  );
}
