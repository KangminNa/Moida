'use client';

import Link from 'next/link';
import { useTeam } from '../../_account/team';
import { useHubs } from '../../_hub/live';
import type { Hub } from '../../_hub/types';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { NewTabLink } from '../../_ui/NewTabLink';
import { APP_URL } from '../../_ui/source';
import { HUBS_HREF } from '../menu';
import { HubDetail } from './HubDetail';
import { HubOther } from './HubOther';
import { HubRow } from './HubRow';
import './hubs.css';

// 컴퓨터 (H1, 독 H1d 2026-12-17, docs/허브.md 8e장): 왼쪽은 컴퓨터 목록과 한 줄 상태, 오른쪽은 고른 컴퓨터의
// 지금 하는 일 · 권한 · 최근 일 · 정보. 고른 컴퓨터는 주소 ?hub=<id>(허브 앱의 "웹에서 열기"도 이 주소로 온다).
// 팀원은 자기 컴퓨터와 허락받은 컴퓨터만 보고, 나머지는 "다른 컴퓨터 요청하기"에서 이름을 골라 요청한다 (2026-12-26).
// 권한은 사람만 준다 (원칙 7). 보내기 · 지우기 같은 확인은 그 컴퓨터 화면에서만 풀어 여기에는 길이 없다.
export function HubsPanel({ picked }: { picked: string | null }) {
  const team = useTeam();
  const hubs = useHubs();
  const action = useAction();
  const { reload } = hubs;
  const error = action.problem ?? hubs.error;
  const list = [...(hubs.data?.hubs ?? [])].sort(
    (a, b) => Number(team.mine(b.ownerId)) - Number(team.mine(a.ownerId)) || rank(a) - rank(b),
  );
  const others = hubs.data?.others ?? [];
  const other = others.find((h) => h.id === picked) ?? null;
  const hub = other ? null : (list.find((h) => h.id === picked) ?? list[0] ?? null);
  const running = list.filter((h) => !h.paused && team.mine(h.ownerId)).length;

  const pauseAll = () => {
    if (
      !window.confirm(
        `${team.many ? '내 ' : ''}컴퓨터 ${running}대를 모두 멈출까요? 하던 일도 멈추고, 다시 켜기는 컴퓨터마다 해요`,
      )
    )
      return;
    void action.run('all:pause', () => api('POST', '/api/hubs/pause-all'), {
      done: '모두 멈췄어요',
      reload,
    });
  };

  if (hubs.data === null)
    return error ? (
      <p className="error">{error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );
  if (list.length + others.length === 0)
    return (
      <div className="panel">
        <h1>연결된 컴퓨터 없음</h1>
        <p className="note">
          컴퓨터에 Moida 앱을 깔고 이 서버 주소로 로그인하면 여기 보여요. 권한은 여기서 컴퓨터마다
          줘요
        </p>
        <NewTabLink className="cta small fit" href={APP_URL}>
          앱 내려받기
        </NewTabLink>
      </div>
    );
  return (
    <div className={picked ? 'split hubs picked' : 'split hubs'}>
      <div className="split-list">
        <header className="page-head">
          <h1>컴퓨터</h1>
          <button
            type="button"
            className="ghost small"
            disabled={running === 0 || action.busy !== null}
            onClick={pauseAll}
          >
            모두 멈추기
          </button>
        </header>
        {error && <p className="error">{error}</p>}
        <ul className="list hub-list" aria-label="컴퓨터 목록">
          {list.map((h) => (
            <li key={h.id}>
              <HubRow hub={h} on={h.id === hub?.id} action={action} reload={reload} />
            </li>
          ))}
        </ul>
        {list.length === 0 && (
          <p className="note rows-empty">내 컴퓨터 없음 · 앱을 깔고 로그인하면 여기 보여요</p>
        )}
        {others.length > 0 && (
          <details className="hub-more" open={other !== null || undefined}>
            <summary>다른 컴퓨터 요청하기</summary>
            <ul className="list hub-list" aria-label="요청할 수 있는 컴퓨터">
              {others.map((h) => (
                <li key={h.id}>
                  <div className={h.id === other?.id ? 'hub-row on' : 'hub-row'}>
                    <Link
                      href={`${HUBS_HREF}?hub=${h.id}`}
                      scroll={false}
                      className="hub-row-main"
                      aria-current={h.id === other?.id || undefined}
                    >
                      <span className="item-main">
                        <b>{h.name}</b>
                        <small>{team.ownerOf(h.ownerId)}</small>
                      </span>
                    </Link>
                    {h.asks.length > 0 && <span className="pill">요청함</span>}
                  </div>
                </li>
              ))}
            </ul>
          </details>
        )}
        <p className="note">
          Moda는 준 권한 안에서만 그 컴퓨터의 브라우저 · 파일 · 셸 · 앱을 써요. 보내기 · 지우기 ·
          결제는 그 컴퓨터 화면에서 사람이 확인해요
        </p>
        <p className="note">
          <NewTabLink href={APP_URL}>앱 내려받기</NewTabLink> · 새 버전에 문제가 있으면 같은 곳에서
          이전 버전을 받아 다시 설치해요
        </p>
      </div>
      <div className="split-detail">
        <Link className="ghost split-back" href={HUBS_HREF}>
          ← 컴퓨터
        </Link>
        {other && <HubOther key={other.id} hub={other} action={action} reload={reload} />}
        {hub && <HubDetail key={hub.id} hub={hub} action={action} reload={reload} />}
      </div>
    </div>
  );
}

/** 목록 순서: 일하는 중 → 연결됨 → 끊김 (같으면 서버 순서: 최근에 본 것부터) */
function rank(hub: Hub): number {
  if (!hub.online) return 2;
  return hub.busy && !hub.paused ? 0 : 1;
}
