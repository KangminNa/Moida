import { SessionPanel } from '../SessionPanel';

export default async function SessionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <section className="console-inner medium" aria-label="세션 상세">
      <SessionPanel key={id} id={id} />
    </section>
  );
}
