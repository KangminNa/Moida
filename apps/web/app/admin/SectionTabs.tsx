import type { SectionTab } from './menu';

// 독 화면 안의 탭 줄 (대화 › 결과물 · 위키 …, 앱 › 스토어). 탭 하나 = 이미 있는 화면 하나라 링크로 둔다
export function SectionTabs({
  label,
  tabs,
  current,
}: {
  label: string;
  tabs: readonly SectionTab[];
  /** 지금 화면의 주소 (menu.tsx placeOf) */
  current: string | null;
}) {
  return (
    <nav className="section-tabs" aria-label={label}>
      {tabs.map((p) => (
        <a
          key={p.href}
          className="section-tab"
          href={p.href}
          aria-current={
            p.href === current || (current !== null && p.also?.includes(current))
              ? 'page'
              : undefined
          }
        >
          {p.name}
        </a>
      ))}
    </nav>
  );
}
