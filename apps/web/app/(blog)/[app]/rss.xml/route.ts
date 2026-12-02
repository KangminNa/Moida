import { appBase, rssResponse } from '../../../_blog/rss';
import { appIn, siteNow } from '../../../_blog/site';
import type { AppFeed } from '../../../_community/types';
import { serverGet } from '../../../_lib/server-api';

// 앱의 RSS (/<앱>/rss.xml, 스토어 1-4 → Moida 2 S5c): 선언서의 feed 표의 공개한 줄 20개를 처음 공개한 순서로.
// 공개 앱이 아니거나 feed 표가 없으면 404, 서버에 닿지 못하면 503: 구독기가 글이 다 사라졌다고 여기지 않게.
export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ app: string }> },
): Promise<Response> {
  const site = await siteNow();
  if (!site) return new Response('', { status: 503 });
  const app = appIn(site, decodeURIComponent((await params).app));
  if (!app) return new Response('', { status: 404 });
  const feed = await serverGet<AppFeed>(`/api/community/feed/${app.id}`, true);
  if (!feed) return new Response('', { status: 503 });
  if (!feed.table) return new Response('', { status: 404 });
  const { space } = site;
  const origin = (space.siteUrl ?? new URL(request.url).origin).replace(/\/+$/, '');
  const base = appBase(app, origin);
  return rssResponse({
    title: `${app.name} · ${space.name || 'Moida'}`,
    description: app.description || space.description || app.name,
    page: base,
    self: `${base}/rss.xml`,
    items: feed.items.map((i) => ({
      title: i.title,
      link: `${base}/${i.path ?? ''}`,
      publishedAt: i.publishedAt,
      summary: i.summary ?? '',
    })),
  });
}
