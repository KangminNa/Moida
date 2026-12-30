'use client';

import { useCallback, useEffect, useState } from 'react';
import type { Hub } from '../../_hub/types';
import { Icon } from '../../_ui/Icon';
import { WorkAddHost } from './WorkAddHost';
import { WorkAddPlain, WorkAddServer } from './WorkAddServer';
import { firstPlace, NO_COMPUTER } from './work-add';
import type { WorkSeat } from './work-list';
import './work-add.css';

const TABS = { github: 'GitHub', url: '주소로 가져오기', plain: '저장소 없이' } as const;
type Tab = keyof typeof TABS;

// 프로젝트 추가 창 (2026-12-30, docs/허브.md 5d-8): 왼쪽 목록의 "프로젝트 +". 주소 ?add=project로 열린다.
// 저장소와 받을 컴퓨터를 고르면 그 컴퓨터의 Moida 앱이 받는다. 끝나면 그 폴더의 새 작업으로 이어진다.
// 컴퓨터 없이 · 저장소 없이는 관리자만 (서버의 프로젝트를 만든다)
export function WorkAddProject({
  hubs,
  wanted,
  admin,
  reload,
  onDone,
  onClose,
}: {
  /** 내 컴퓨터들 */
  hubs: readonly Hub[];
  /** 보고 있던 컴퓨터 */
  wanted: string | null;
  admin: boolean;
  reload: () => Promise<void>;
  /** 새 작업을 열 자리 */
  onDone: (seat: WorkSeat) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<Tab>('github');
  const [chosen, setChosen] = useState<string | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const added = useCallback(
    ({ hubId, folder, projectId }: { hubId: string; folder: string; projectId: string | null }) => {
      void reload();
      onDone({ target: hubId, dir: folder, projectId });
    },
    [reload, onDone],
  );

  // 주소로는 컴퓨터에만 받는다
  const alone = admin && tab === 'github';
  const first = firstPlace(hubs, wanted, alone);
  const place = chosen === null || (chosen === NO_COMPUTER && !alone) ? first : chosen;
  // 고른 컴퓨터가 꺼져도 그대로 둔다: 받던 화면이 다른 컴퓨터로 바뀌지 않게
  const hub = hubs.find((h) => h.id === place) ?? null;
  useEffect(() => {
    if (chosen === null && hub) setChosen(hub.id);
  }, [chosen, hub]);
  const made = (project: { id: string }) =>
    onDone({ target: 'server', dir: null, projectId: project.id });

  return (
    <div className="work-palette-back">
      <button type="button" className="work-palette-shade" aria-label="닫기" onClick={onClose} />
      <div className="work-add" role="dialog" aria-modal="true" aria-label="프로젝트 추가">
        <header>
          <h2>프로젝트 추가</h2>
          <button type="button" aria-label="창 닫기" onClick={onClose}>
            <Icon name="x" />
          </button>
        </header>
        <nav aria-label="가져올 곳">
          {(Object.keys(TABS) as Tab[])
            .filter((t) => admin || t !== 'plain')
            .map((t) => (
              <button
                key={t}
                type="button"
                aria-current={t === tab ? 'page' : undefined}
                onClick={() => setTab(t)}
              >
                {TABS[t]}
              </button>
            ))}
        </nav>
        {tab !== 'plain' && (hubs.length > 0 || alone) && (
          <fieldset className="work-add-hosts" aria-label="받을 컴퓨터">
            <span aria-hidden="true">받을 컴퓨터</span>
            {hubs.map((h) => (
              <button
                key={h.id}
                type="button"
                aria-pressed={h.id === place}
                disabled={!h.online && h.id !== place}
                onClick={() => setChosen(h.id)}
              >
                <i data-on={h.online || undefined} aria-hidden="true" />
                {h.online ? h.name : `${h.name} · 꺼짐`}
              </button>
            ))}
            {alone && (
              <button
                type="button"
                aria-pressed={place === NO_COMPUTER}
                onClick={() => setChosen(NO_COMPUTER)}
              >
                컴퓨터 없이
              </button>
            )}
          </fieldset>
        )}
        {tab === 'plain' ? (
          <WorkAddPlain reload={reload} onDone={made} />
        ) : hub ? (
          <WorkAddHost key={hub.id} hub={hub} byUrl={tab === 'url'} onDone={added} />
        ) : place === NO_COMPUTER ? (
          <WorkAddServer reload={reload} onDone={made} />
        ) : (
          <>
            <div className="work-add-say">
              <b>켜진 컴퓨터가 없어요</b>
              <p>저장소를 받을 컴퓨터에서 Moida 앱을 켜 주세요</p>
            </div>
            <footer className="work-add-foot" />
          </>
        )}
      </div>
    </div>
  );
}
