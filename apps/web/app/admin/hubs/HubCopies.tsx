'use client';

import Link from 'next/link';
import { useHubCopies } from '../../_hub/live';
import type { Hub, HubCopy } from '../../_hub/types';
import { ago } from '../../_lib/time-ago';
import type { Action } from '../../_lib/use-action';
import { CHATS_HREF } from '../menu';
import { removeCopy } from './copy-actions';

/** 컴퓨터마다 둘 수 있는 사본 수 (서버 Workspace.MAX) */
const COPIES_MAX = 20;

const STATE: Readonly<Record<HubCopy['state'], string | null>> = {
  making: '만드는 중',
  ready: null,
  failed: '만들지 못함',
  removing: '지우는 중',
  removed: '지움',
};

/** 그 컴퓨터에 남은 저장소 사본 (O2, docs/허브.md 5n): 브랜치 · 원본 · 세션으로 가기 · 지우기. 세션을 지워도 사본은 남는다 */
export function HubCopies({ hub, action }: { hub: Hub; action: Action }) {
  const list = useHubCopies(hub.id);
  const copies = list.data?.workspaces ?? [];
  if (list.error) return <p className="error">{list.error}</p>;
  if (copies.length === 0) return null;
  return (
    <>
      <h3>
        사본 {copies.length} / {COPIES_MAX}
      </h3>
      <ul className="list hub-grants" aria-label={`${hub.name}의 사본`}>
        {copies.map((c) => (
          <li key={c.id} className="row">
            <span className="item-main">
              <Link href={`${CHATS_HREF}/${c.chatId}`} title={c.path ?? undefined}>
                {c.branch}
              </Link>
              <small className="note">
                {c.source} · {ago(c.createdAt)}
                {STATE[c.state] ? ` · ${STATE[c.state]}` : ''}
              </small>
            </span>
            <button
              type="button"
              className="ghost small"
              disabled={
                !hub.online ||
                action.busy !== null ||
                c.state === 'making' ||
                c.state === 'removing'
              }
              title={hub.online ? undefined : '컴퓨터가 켜지면 지울 수 있어요'}
              onClick={() => void removeCopy(c, action, list.reload)}
            >
              지우기
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
