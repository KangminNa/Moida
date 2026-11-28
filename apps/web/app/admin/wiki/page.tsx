import Link from 'next/link';
import { GraphPanel } from './GraphPanel';
import { WikiPanel } from './WikiPanel';

const GRAPH_VIEW = 'graph';

// 그래프의 "위키 열기"(?wiki=<id>)로 들어오면 그 위키를 바로 연다. ?view=score면 점수순 목록.
// 지식 그래프는 위키의 다른 보기다 (?view=graph, 2026-11-28 보관함 정리: 보관함의 탭에서 옮겼다)
export default async function WikiPage({
  searchParams,
}: {
  searchParams: Promise<{ wiki?: string; view?: string }>;
}) {
  const { wiki, view } = await searchParams;
  const graph = view === GRAPH_VIEW;
  return (
    <section className="console-inner wide" aria-label="위키">
      <header className="page-head">
        <h1>위키</h1>
        <nav className="chips" aria-label="위키 보기">
          <Link className="chip" href="/admin/wiki" aria-current={graph ? undefined : 'true'}>
            목록
          </Link>
          <Link
            className="chip"
            href={`/admin/wiki?view=${GRAPH_VIEW}`}
            aria-current={graph ? 'true' : undefined}
          >
            그래프
          </Link>
        </nav>
      </header>
      {graph ? <GraphPanel /> : <WikiPanel openId={wiki ?? null} view={view ?? null} />}
    </section>
  );
}
