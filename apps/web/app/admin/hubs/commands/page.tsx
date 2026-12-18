import { CommandsPanel } from './CommandsPanel';

export const metadata = { title: '명령 · Moida', robots: { index: false } };

// 컴퓨터 › 명령 (T8d 2026-12-18, docs/허브.md 5e장): Moda가 허브에서 부르는 명령 책 · 버전 · 정리 큐.
// 고른 명령은 주소 ?name=<이름>. 읽기 · 쓰기는 패널이 한다
export default async function HubCommandsPage({
  searchParams,
}: {
  searchParams: Promise<{ name?: string }>;
}) {
  const { name } = await searchParams;
  return (
    <section className="console-inner" aria-label="명령">
      <CommandsPanel picked={name ?? null} />
    </section>
  );
}
