import { SchedulesPanel } from './SchedulesPanel';

export const metadata = { title: '스케줄 · Moida', robots: { index: false } };

// 스케줄: 정한 시각에 작업을 만든다. 에이전트 화면에서 오면 그 에이전트가 담당인 것만 (주소의 agent).
// 캘린더에서 오면 그날(주소의 on, YYYY-MM-DD)의 한 번 실행으로 새 스케줄을 연다 (캘린더 C2).
export default async function SchedulesPage({
  searchParams,
}: {
  searchParams: Promise<{ agent?: string; on?: string }>;
}) {
  const { agent, on } = await searchParams;
  return (
    <section className="console-inner" aria-label="스케줄">
      <SchedulesPanel agentId={agent ?? null} on={on ?? null} />
    </section>
  );
}
