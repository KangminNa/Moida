import { Icon } from '../_ui/Icon';
import { MoidaMark } from '../_ui/MoidaMark';
import { Tick } from '../_ui/Tick';
import {
  APPROVALS_HREF,
  BROWSER_HREF,
  CHAT_HREF,
  CONSOLE_SPACES,
  type ConsoleSpace,
  DOCK,
  SETTINGS_SECTION,
} from './menu';
import { NotificationBell } from './NotificationBell';

// 독 (2026-11-16 떠 있는 화면, 2026-12-05 B2 아래로): 데스크톱은 화면 아래 가운데에 가로로 떠 있는 반투명 층이고
// 자리를 차지하지 않는다 (창이 화면 끝까지, 서버 브라우저 화면 위에서는 작게 줄고 옅어진다). 폰은 아래에 붙은 막대.
// 왼쪽부터 공간 전환(뉴스레터 · 내 작업, 작업장 W1c), 고른 공간의 화면들, 끝 묶음은 알림 · 설정 (폰에서는 위쪽 줄 오른쪽).
// 메뉴는 일반 링크로 둔다: 글 편집기의 "저장 안 한 내용" 확인(beforeunload)이 페이지를 떠날 때 돌아야 한다.
export function ConsoleDock({
  here,
  space,
  pendingCount,
  siteName,
  logoUrl,
  browserOn,
}: {
  /** 지금 화면 (menu.tsx placeOf의 section.key) */
  here: string;
  /** 그릴 공간 (menu.tsx spaceOf) */
  space: ConsoleSpace;
  /** 기다리는 승인 수. 없으면 null */
  pendingCount: string | null;
  siteName: string;
  logoUrl: string | null;
  /** 서버 브라우저 패키지가 켜져 있는가 (꺼져 있으면 브라우저 칸을 그리지 않는다) */
  browserOn: boolean;
}) {
  return (
    <nav className="dock" aria-label="화면">
      <a className="dock-brand" href={CHAT_HREF} title={siteName || 'Moida'}>
        {logoUrl ? (
          // biome-ignore lint/performance/noImgElement: 작은 로고 하나라 Next의 이미지 최적화를 거치지 않는다
          <img className="brand-logo" src={logoUrl} alt={siteName || 'Moida'} />
        ) : (
          <>
            <MoidaMark />
            <span className="sr">{siteName || 'Moida'}</span>
          </>
        )}
      </a>
      <div className="dock-spaces">
        {CONSOLE_SPACES.map((c) => (
          <a
            key={c.key}
            className="dock-space"
            href={c.href}
            aria-current={space === c.key ? 'true' : undefined}
          >
            {c.name}
          </a>
        ))}
      </div>
      {DOCK.filter(
        (s) => (s.space === space || s.space === 'both') && (browserOn || s.href !== BROWSER_HREF),
      ).map((s) => (
        <a
          key={s.key}
          className="dock-item"
          href={s.href}
          aria-current={here === s.key ? 'page' : undefined}
        >
          <Icon name={s.icon} />
          <span className="dock-label">{s.name}</span>
          {s.href === APPROVALS_HREF && pendingCount && (
            <span className="dock-count">
              <span className="sr">대기 </span>
              <Tick value={pendingCount} />
              <span className="sr">건</span>
            </span>
          )}
        </a>
      ))}
      <div className="dock-extra">
        <NotificationBell />
        <a
          className="dock-item"
          href={SETTINGS_SECTION.href}
          aria-current={here === SETTINGS_SECTION.key ? 'page' : undefined}
        >
          <Icon name={SETTINGS_SECTION.icon} />
          <span className="dock-label">{SETTINGS_SECTION.name}</span>
        </a>
      </div>
    </nav>
  );
}
