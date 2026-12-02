import { SkillPanel } from './SkillPanel';

export const metadata = { title: '스킬 · Moida', robots: { index: false } };

// 스킬 메뉴. 페이지는 틀만 두고, 읽기·쓰기는 클라이언트 패널이 서버 API로 한다.
// ?role=<역할 키>면 그 역할의 스킬과 성장 기록을 먼저 보인다 (에이전트 화면의 "스킬 · 성장", 2026-11-28)
export default async function SkillPage({
  searchParams,
}: {
  searchParams: Promise<{ role?: string }>;
}) {
  const { role } = await searchParams;
  return (
    <section className="console-inner narrow" aria-label="스킬">
      <SkillPanel role={role ?? null} />
    </section>
  );
}
