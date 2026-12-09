import { RoomPanel } from './RoomPanel';

export const metadata = { title: '작업 · Moida', robots: { index: false } };

// 작업 하나 (docs/작업장.md 12.8): 결과물과 버전 · 댓글(?item=<결과물>), 기억 탭(?tab=brief), 넘김 탭(?tab=handoffs), 템플릿 탭(?tab=templates), 디자인 작업의 Penpot 사람 탭(?tab=people). 읽기 · 쓰기는 패널이 한다
export default async function RoomPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; item?: string }>;
}) {
  const { id } = await params;
  const { tab, item } = await searchParams;
  return (
    <section className="console-inner" aria-label="작업">
      <RoomPanel
        id={id}
        tab={
          tab === 'brief' || tab === 'handoffs' || tab === 'templates' || tab === 'people'
            ? tab
            : 'board'
        }
        itemId={item ?? null}
      />
    </section>
  );
}
