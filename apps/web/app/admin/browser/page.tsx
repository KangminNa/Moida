import { BrowserPanel } from './BrowserPanel';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const metadata = { title: '브라우저 · Moida', robots: { index: false } };

// 브라우저 창 (B2-2, docs/브라우저.md 11장): 서버 브라우저 화면이 창 가득, 대화는 오른쪽에 떠 있는 칸.
// 칸에 연 대화는 주소의 ?chat=<id>라 새로 고쳐도 · 뒤로 가도 그대로다. ?url=은 그 주소를 새 탭으로 한 번 연다 (첫 화면의 찾기 칸, 2026-12-12)
export default async function BrowserWindow({
  searchParams,
}: {
  searchParams: Promise<{ chat?: string; url?: string }>;
}) {
  const { chat, url } = await searchParams;
  return (
    <BrowserPanel
      chatId={chat && UUID.test(chat) ? chat : null}
      openUrl={url && /^https?:\/\/\S{1,2000}$/i.test(url) ? url : null}
    />
  );
}
