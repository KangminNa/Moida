import { SessionPanel } from '../SessionPanel';

export default async function SessionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ from?: string }>;
}) {
  const { id } = await params;
  const { from } = await searchParams;
  // 대화의 "본 세션"이 주는 줄 번호 (C2)
  const at = Number(from);
  return (
    <section className="console-inner medium" aria-label="세션 상세">
      <SessionPanel
        key={`${id}:${from ?? ''}`}
        id={id}
        at={Number.isInteger(at) && at > 0 ? at : null}
      />
    </section>
  );
}
