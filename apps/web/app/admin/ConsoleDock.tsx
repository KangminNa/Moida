import { Icon } from '../_ui/Icon';
import { ModaFace } from '../_ui/ModaFace';
import { Tick } from '../_ui/Tick';
import { APPROVALS_HREF, DOCK, HOME_HREF, SETTINGS_SECTION } from './menu';
import { NotificationBell } from './NotificationBell';

// 독 (2026-11-16 떠 있는 화면, 2026-12-05 B2 아래로): 데스크톱은 화면 아래 가운데에 가로로 떠 있는 반투명 층이고
// 자리를 차지하지 않는다 (창이 화면 끝까지, 서버 브라우저 화면 위에서는 작게 줄고 옅어진다). 폰은 아래에 붙은 막대.
// 왼쪽 끝은 Moda 얼굴(O.D, 2026-12-07, 누르면 새 대화), 화면들(대화 · 프로젝트 · 승인, 2026-12-07 대화 먼저), 끝 묶음은 알림 · 설정 (폰에서는 위쪽 줄 오른쪽).
// 서버 브라우저는 K1부터 독에 화면 칸이 없고, U2(2026-12-06)부터 화면 대신 옆 칸을 여닫는 단추다 (ConsoleAside).
// 뉴스레터 · 내 작업 공간 전환은 2026-12-05에, 뉴스레터는 2026-12-06에 없앴다.
// 메뉴는 일반 링크로 둔다: 글 편집기의 "저장 안 한 내용" 확인(beforeunload)이 페이지를 떠날 때 돌아야 한다.
export function ConsoleDock({
  here,
  pendingCount,
  siteName,
  logoUrl,
  aside,
}: {
  /** 지금 화면 (menu.tsx placeOf의 section.key, 아래 화면이면 그 위 화면) */
  here: string;
  /** 기다리는 승인 수. 없으면 null */
  pendingCount: string | null;
  siteName: string;
  logoUrl: string | null;
  /** 옆 칸 화면을 가진 패키지의 칸 (콘솔 U2, 서버 브라우저). 없으면 null */
  aside: { name: string; icon: string; open: boolean; toggle: () => void } | null;
}) {
  return (
    <nav className="dock" aria-label="화면">
      <a className="dock-brand" href={HOME_HREF} title={siteName || 'Moida'}>
        {logoUrl ? (
          // biome-ignore lint/performance/noImgElement: 작은 로고 하나라 Next의 이미지 최적화를 거치지 않는다
          <img className="brand-logo" src={logoUrl} alt={siteName || 'Moida'} />
        ) : (
          <>
            <ModaFace size={30} />
            <span className="sr">{siteName || 'Moida'}</span>
          </>
        )}
      </a>
      {DOCK.filter((s) => !s.hidden).map((s) => (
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
      {aside && (
        <button
          type="button"
          className="dock-item"
          aria-pressed={aside.open}
          title={aside.open ? `${aside.name} 옆 칸 닫기` : `${aside.name} 옆 칸 열기`}
          onClick={aside.toggle}
        >
          <Icon name={aside.icon} />
          <span className="dock-label">{aside.name}</span>
        </button>
      )}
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
