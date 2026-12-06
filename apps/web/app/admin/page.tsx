import { redirect } from 'next/navigation';
import { CHAT_HREF } from './menu';
import { RepoProjectsPanel } from './projects/RepoProjectsPanel';

export const metadata = { title: '프로젝트 · Moida', robots: { index: false } };

// 콘솔의 첫 화면은 프로젝트 목록이다 (콘솔 K1 2026-12-06, docs/작업장.md 19장. 전에는 새 대화).
// 예전 "대화로 맡기기" 주소(/admin?draft= · ?refs= · ?room=)는 새 대화(/admin/chat)로 그대로 넘긴다
export default async function AdminHome({
  searchParams,
}: {
  searchParams: Promise<{ draft?: string; refs?: string; room?: string }>;
}) {
  const asked = await searchParams;
  const query = new URLSearchParams();
  for (const key of ['draft', 'refs', 'room'] as const) {
    const value = asked[key];
    if (typeof value === 'string') query.set(key, value);
  }
  if (query.size > 0) redirect(`${CHAT_HREF}?${query.toString()}`);
  return (
    <section className="console-inner narrow" aria-label="프로젝트">
      <RepoProjectsPanel />
    </section>
  );
}
