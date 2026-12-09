'use client';

import { useRouter } from 'next/navigation';
import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { useProjects } from '../../../_task/live';
import { ITEM_KIND_LABELS, ROOM_KIND_LABELS } from '../../../_workshop/labels';
import { useBoard, useHandoffs, useRooms } from '../../../_workshop/live';
import type { Handoff, Room } from '../../../_workshop/types';
import { ROOMS_HREF } from '../../menu';
import { type HandoffBody, HandoffForm } from './HandoffForm';

/** 결과물마다 넘길 수 있는 버전 수 (새것부터) */
const PER_ITEM = 3;

// 넘김 탭 (H, docs/작업장.md 18.4): 앞 작업에서 받은 것 · 다음 작업에 넘긴 것, 그리고 넘기기.
// 같은 프로젝트의 작업끼리만 (프로젝트 없는 작업은 넘기지 않는다). 승인 없이 바로 넘어간다 (H-D3)
export function HandoffPanel({ room }: { room: Room }) {
  const router = useRouter();
  const handoffs = useHandoffs(room.id);
  const board = useBoard(room.id, true);
  const rooms = useRooms();
  const projects = useProjects();
  const action = useAction();
  const project = projects.data?.items.find((p) => p.id === room.projectId) ?? null;

  async function submit(body: HandoffBody): Promise<boolean> {
    if (body.to === 'room') {
      const { to: _, ...rest } = body;
      const reply = await action.run(
        'hand',
        () => api('POST', `/api/rooms/${room.id}/handoffs`, rest),
        { done: '넘김', reload: handoffs.reload },
      );
      return !!reply?.ok;
    }
    const { to: _, ...rest } = body;
    const reply = await action.run(
      'open',
      () => api<Room>('POST', '/api/rooms', { ...rest, goal: '', projectId: room.projectId }),
      { done: '작업을 열고 넘김' },
    );
    if (reply?.ok) router.push(`${ROOMS_HREF}/${reply.data.id}`);
    return !!reply?.ok;
  }

  const versions = (board.data?.items ?? []).flatMap((item) =>
    item.versions.slice(0, PER_ITEM).map((v) => ({
      id: v.id,
      label: `${item.title} v${v.n} (${ITEM_KIND_LABELS[item.kind]})`,
    })),
  );
  const targets = (rooms.data?.items ?? [])
    .filter((r) => r.projectId === room.projectId && r.id !== room.id && !r.archived)
    .map((r) => ({ id: r.id, name: r.name, kind: r.kind }));
  const kinds: Room['kind'][] = project?.repoId
    ? ['design', 'browser', 'code', 'video']
    : ['design', 'browser', 'video'];
  const d = handoffs.data;

  return (
    <div className="stack">
      {room.projectId === null ? (
        <p className="rows-empty">프로젝트에 둔 작업끼리만 넘겨요. 편집에서 프로젝트를 고르세요</p>
      ) : room.archived ? (
        <p className="rows-empty">보관한 작업은 넘기지 않아요</p>
      ) : (
        board.data &&
        rooms.data && (
          <HandoffForm
            versions={versions}
            rooms={targets}
            kinds={kinds}
            busy={action.busy !== null}
            problem={action.problem}
            onSubmit={submit}
          />
        )
      )}
      {handoffs.error && <p className="error">{handoffs.error}</p>}
      {!d ? (
        !handoffs.error && <p className="label-mono loading">불러오는 중…</p>
      ) : (
        <>
          <HandoffRows title="받은 것" rows={d.received} side="from" />
          <HandoffRows title="넘긴 것" rows={d.sent} side="to" />
        </>
      )}
    </div>
  );
}

/** 받은 것은 보낸 작업, 넘긴 것은 받은 작업으로 잇는다 (최근 50개) */
function HandoffRows({
  title,
  rows,
  side,
}: {
  title: string;
  rows: readonly Handoff[];
  side: 'from' | 'to';
}) {
  return (
    <section className="panel stack" aria-label={title}>
      <b>
        {title} <span className="pill">{rows.length}</span>
      </b>
      {rows.length === 0 ? (
        <p className="rows-empty">아직 없어요</p>
      ) : (
        <ul className="rows">
          {rows.map((h) => {
            const other = h[side];
            return (
              <li key={h.id} className="stack">
                <span>
                  <a href={`${ROOMS_HREF}/${other.id}?item=${h.item.id}`}>{other.name}</a>{' '}
                  <span className="pill">{ROOM_KIND_LABELS[other.kind]}</span> · {h.item.title} v
                  {h.version.n}
                  {h.byKind === 'agent' && <span className="pill">Moda 에이전트</span>}
                </span>
                {h.note && <small>{h.note}</small>}
                <small className="label-mono">{h.createdAt.slice(0, 16).replace('T', ' ')}</small>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
