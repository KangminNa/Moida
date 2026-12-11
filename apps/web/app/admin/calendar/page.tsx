import { CalendarPanel } from './CalendarPanel';

export const metadata = { title: '캘린더 · Moida', robots: { index: false } };

// 캘린더 (C2, 2026-12-11): 일정 · 자동화 · 끝까지 모드를 한 달 · 한 주로. 보기와 연 칸은 주소에 둔다 (뒤로 가기가 칸만 닫게)
export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; at?: string; day?: string; event?: string }>;
}) {
  const { view, at, day, event } = await searchParams;
  return (
    <section className="console-inner" aria-label="캘린더">
      <CalendarPanel
        week={view === 'week'}
        at={at ?? null}
        day={day ?? null}
        eventId={event ?? null}
      />
    </section>
  );
}
