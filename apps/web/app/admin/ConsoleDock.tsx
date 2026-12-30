'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { Fragment, type MouseEvent } from 'react';
import { useTeam } from '../_account/team';
import { useHubs } from '../_hub/live';
import { Icon } from '../_ui/Icon';
import { ModaFace } from '../_ui/ModaFace';
import { Tick } from '../_ui/Tick';
import { WORK_VIEW_EVENT } from './chats/use-work-keys';
import {
  APPROVALS_HREF,
  BOARD_HREF,
  DOCK,
  HOME_HREF,
  HUBS_HREF,
  MEMBER_SETTINGS_HREF,
  memberMay,
  SETTINGS_SECTION,
  TOOLS_HREF,
} from './menu';
import { NotificationBell } from './NotificationBell';

// 독 (2026-11-16 떠 있는 화면, 2026-12-05 B2 아래로, 2026-12-18 왼쪽 막대): 데스크톱은 창 왼쪽의 세로 막대(아이콘 + 작은 이름)라
// 입력 칸 · 대화를 가리지 않는다. 폰은 아래에 붙은 막대.
// 차례는 앱의 왼쪽 막대와 같다 (2026-12-30): 작업 · 알림 · 진행판 · 연결, 그 아래 웹에만 있는 승인 · 파일 · 브라우저 · 컴퓨터, 끝에 설정.
// 폰은 알림 · 설정을 위쪽 줄 오른쪽에 두고 연결은 설정 안에서 간다. 맨 위는 사이트 로고, 정하지 않았으면 Moda 얼굴(O.D).
// 서버 브라우저는 K1에 독에서 뺐다가 U2(2026-12-06)에 옆 칸 단추로, U4에 다시 화면 칸이 됐다 (화면 + 오른쪽 Moda 칸).
// 뉴스레터 · 내 작업 공간 전환은 2026-12-05에, 뉴스레터는 2026-12-06에 없앴다.
// 메뉴는 일반 링크로 둔다: 글 편집기의 "저장 안 한 내용" 확인(beforeunload)이 페이지를 떠날 때 돌아야 한다.
export function ConsoleDock({
  here,
  pendingCount,
  siteName,
  logoUrl,
}: {
  /** 지금 화면 (menu.tsx placeOf의 section.key, 아래 화면이면 그 위 화면) */
  here: string;
  /** 기다리는 승인 수. 없으면 null */
  pendingCount: string | null;
  siteName: string;
  logoUrl: string | null;
}) {
  const { admin, mine } = useTeam();
  // 내 컴퓨터를 쓰게 해 달라는 요청 (O5b)
  const hubs = useHubs().data?.hubs ?? [];
  const asks = hubs.reduce((n, h) => n + (mine(h.ownerId) ? h.asks.length : 0), 0);
  const pathname = usePathname();
  const working = pathname === HOME_HREF;
  const board = useSearchParams().get('view') === 'board' && working;
  const tools = pathname?.startsWith(TOOLS_HREF) === true;
  /** 작업 화면에서 누르면 그 안에서 바꾼다 (연 탭이 남는다) */
  const within = (view: 'work' | 'board') => (e: MouseEvent) => {
    if (!working || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    window.dispatchEvent(new CustomEvent(WORK_VIEW_EVENT, { detail: view }));
  };
  return (
    <nav className="dock" aria-label="화면">
      <a className="dock-brand" href={HOME_HREF} title={siteName || 'Moida'}>
        {logoUrl ? (
          // biome-ignore lint/performance/noImgElement: 작은 로고 하나라 Next의 이미지 최적화를 거치지 않는다
          <img className="brand-logo" src={logoUrl} alt={siteName || 'Moida'} />
        ) : (
          <>
            <ModaFace size={20} />
            <span className="sr">{siteName || 'Moida'}</span>
          </>
        )}
      </a>
      {DOCK.filter((s) => admin || memberMay(s.href)).map((s) => (
        <Fragment key={s.key}>
          <a
            className="dock-item"
            href={s.href}
            title={s.name}
            aria-current={here === s.key && !board ? 'page' : undefined}
            onClick={s.href === HOME_HREF ? within('work') : undefined}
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
            {s.href === HUBS_HREF && asks > 0 && (
              <span className="dock-count">
                <span className="sr">허락 요청 </span>
                {asks}
                <span className="sr">건</span>
              </span>
            )}
          </a>
          {s.href === HOME_HREF && (
            <>
              {admin && <NotificationBell />}
              <a
                className="dock-item"
                href={BOARD_HREF}
                title="진행판"
                aria-current={board ? 'page' : undefined}
                onClick={within('board')}
              >
                <Icon name="list" />
                <span className="dock-label">진행판</span>
              </a>
              {admin && (
                <a
                  className="dock-item dock-tools"
                  href={TOOLS_HREF}
                  title="연결 (MCP · API)"
                  aria-current={tools ? 'page' : undefined}
                >
                  <Icon name="link" />
                  <span className="dock-label">연결</span>
                </a>
              )}
            </>
          )}
        </Fragment>
      ))}
      <div className="dock-extra">
        <a
          className="dock-item"
          href={admin ? SETTINGS_SECTION.href : MEMBER_SETTINGS_HREF}
          title={SETTINGS_SECTION.name}
          aria-current={here === SETTINGS_SECTION.key && !tools ? 'page' : undefined}
        >
          <Icon name={SETTINGS_SECTION.icon} />
          <span className="dock-label">{SETTINGS_SECTION.name}</span>
        </a>
      </div>
    </nav>
  );
}
