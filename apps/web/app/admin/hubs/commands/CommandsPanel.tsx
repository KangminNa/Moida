'use client';

import Link from 'next/link';
import { HAND_LABEL } from '../../../_hub/labels';
import { useHubCommands } from '../../../_hub/live';
import type { HubCommand } from '../../../_hub/types';
import { useAction } from '../../../_lib/use-action';
import { HUB_COMMANDS_HREF } from '../../menu';
import '../hubs.css';
import { CommandDetail } from './CommandDetail';
import { CommandQueue } from './CommandQueue';

// 명령 (T8d 2026-12-18): Moda가 허브에서 부르는 도구 목록. 명령은 도구일 뿐이고 결과물을 만드는 일은
// Moda가 계획을 세워 명령들을 잇는다. 사람은 끄기 · 버전 고르기만 한다 (지우기 없음, 버전은 쌓이기만)
export function CommandsPanel({ picked }: { picked: string | null }) {
  const book = useHubCommands();
  const action = useAction();
  const list = book.data?.commands ?? [];
  const one = list.find((c) => c.name === picked) ?? null;
  const error = action.problem ?? book.error;

  if (book.data === null)
    return error ? (
      <p className="error">{error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );
  return (
    <div className={picked ? 'split hubs picked' : 'split hubs'}>
      <div className="split-list">
        <header className="page-head">
          <h1>명령</h1>
          <span className="note">{list.length}개</span>
        </header>
        {error && <p className="error">{error}</p>}
        <ul className="list book-list" aria-label="명령 목록">
          {list.map((c) => (
            <li key={c.name}>
              <Link
                className={c.name === one?.name ? 'row on' : 'row'}
                href={`${HUB_COMMANDS_HREF}?name=${encodeURIComponent(c.name)}`}
              >
                <b>{c.name}</b>
                <span className="note">{c.hands.map((h) => HAND_LABEL[h]).join(' · ')}</span>
                {marks(c).map((m) => (
                  <span key={m} className={m === '흔들림' ? 'pill strong' : 'pill'}>
                    {m}
                  </span>
                ))}
              </Link>
              <p className="note">
                {c.summary} · {c.uses}번 · 실패 {c.fails}
              </p>
            </li>
          ))}
        </ul>
        <p className="note">
          Moda는 짧은 동작 하나면 명령 하나를 부르고, 결과물을 만드는 일은 계획을 세워 명령을
          잇습니다. 명령 없이 해낸 일은 아래 큐를 거쳐 새 명령 · 새 버전이 돼요
        </p>
        <h2>정리 큐</h2>
        <CommandQueue />
      </div>
      <div className="split-detail">
        <Link className="ghost split-back" href={HUB_COMMANDS_HREF}>
          ← 명령
        </Link>
        {one ? (
          <CommandDetail key={one.name} command={one} action={action} />
        ) : (
          <p className="note rows-empty">명령을 고르면 버전이 보여요</p>
        )}
      </div>
    </div>
  );
}

/** 줄의 표시: 끔 · 고정 · 흔들림 · 만든 쪽 */
function marks(c: HubCommand): string[] {
  const out: string[] = [];
  if (c.disabled) out.push('끔');
  if (c.pinned) out.push(`v${c.revision} 고정`);
  if (c.shaky) out.push('흔들림');
  if (c.createdBy === 'moda') out.push('Moda가 만듦');
  return out;
}
