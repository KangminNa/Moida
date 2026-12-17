'use client';

import { useCallback, useEffect, useState } from 'react';
import type { HubList } from '../../_hub/types';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { useLiveValue } from '../../_lib/use-live';
import { HubCard } from './HubCard';

/** 연결 상태 · 스크립트는 바뀌어도 변경 신호가 없다. 이 간격으로 다시 읽는다 */
const REREAD_MS = 10_000;

// 설정 › 컴퓨터 (H1): 허브 앱을 깐 컴퓨터 목록. 컴퓨터마다 이름 · 연결 · 멈춤 · 권한 · 최근 스크립트.
// 권한은 사람만 준다 (원칙 7). 보내기 · 지우기 같은 확인은 그 컴퓨터 화면에서만 풀어 여기에는 길이 없다.
export function HubsPanel() {
  const hubs = useLiveValue('hubs', () => api<HubList>('GET', '/api/hubs'), null);
  const action = useAction();
  const { reload } = hubs;
  const reread = useCallback(() => reload(), [reload]);
  useEffect(() => {
    const timer = setInterval(() => void reread(), REREAD_MS);
    return () => clearInterval(timer);
  }, [reread]);
  const error = action.problem ?? hubs.error;
  // 허브 앱의 "웹에서 열기"는 ?hub=<id>로 온다: 그 컴퓨터를 보이는 자리로
  const [focus, setFocus] = useState<string | null>(null);
  const loaded = hubs.data !== null;
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('hub');
    if (!id || !loaded) return;
    setFocus(id);
    document.getElementById(`hub-${id}`)?.scrollIntoView({ block: 'start' });
  }, [loaded]);

  return (
    <>
      {error && <p className="error">{error}</p>}
      {hubs.data === null ? (
        !error && <p className="label-mono loading">불러오는 중…</p>
      ) : hubs.data.hubs.length === 0 ? (
        <div className="panel">
          <b>연결된 컴퓨터 없음</b>
          <p className="note">
            컴퓨터에 Moida 허브 앱을 깔고 이 블로그 주소로 로그인하면 여기 보여요. 로그인하면 허브
            기기가 생기고, 권한은 여기서 컴퓨터마다 줘요
          </p>
        </div>
      ) : (
        <ul className="list" aria-label="컴퓨터 목록">
          {hubs.data.hubs.map((hub) => (
            <li key={hub.id} id={`hub-${hub.id}`} aria-current={focus === hub.id || undefined}>
              <HubCard hub={hub} action={action} reload={reread} />
            </li>
          ))}
        </ul>
      )}
      <p className="note">
        Moda는 준 권한 안에서만 그 컴퓨터의 브라우저 · 파일 · 셸 · 앱을 써요. 보내기 · 지우기 ·
        결제는 그 컴퓨터 화면에서 사람이 확인해야 해요. 멈추면 하던 스크립트도 그 자리에서 멈춰요
      </p>
    </>
  );
}
