import { AdminOnly } from '../AdminOnly';
import { PlanStats } from './PlanStats';
import { SessionsPanel } from './SessionsPanel';
import { Withheld } from './Withheld';

// 세션 (S1f, docs/세션.md 8장): 기기 · Moda가 남긴 세션을 찾고 고른다. 거르기는 주소에 둔다 (상세에서 돌아와도 같은 목록)
export default async function SessionsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; tool?: string; origin?: string; device?: string }>;
}) {
  const { q, tool, origin, device } = await searchParams;
  return (
    <section className="console-inner wide" aria-label="세션">
      <header className="page-head">
        <h1>세션</h1>
      </header>
      <AdminOnly>
        <PlanStats />
        <Withheld />
      </AdminOnly>
      <SessionsPanel
        q={q ?? ''}
        tool={tool ?? null}
        origin={origin ?? null}
        device={device ?? null}
      />
    </section>
  );
}
