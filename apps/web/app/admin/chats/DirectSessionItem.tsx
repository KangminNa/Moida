'use client';

import { useState } from 'react';
import { useTeam } from '../../_account/team';
import type { DirectSession } from '../../_hub/types';
import { api } from '../../_lib/client-api';
import { ago } from '../../_lib/time-ago';
import { useAction } from '../../_lib/use-action';
import type { SessionSource } from '../../_session/types';
import { DIRECT_TEXT, directState, directTitle, overlapText } from './direct-rail';
import { WorkDot } from './WorkRow';

// 사람이 터미널에서 직접 연 Claude Code · Codex 세션 하나 (docs/허브.md 5p-4). 진행판의 카드(card)와 세션 목록의 줄(row).
// 누르면 나눈 대화가 열리고 거기서 바로 이어서 시킨다 (5p-7). 아직 모이지 않았으면 그 자리에 어디서 이어 갈지 적는다. 터미널의 세션을 멈추거나 허락하는 길은 없다
/** 직접 연 세션을 여는 길: 지금 연 것(도구가 붙인 번호)과 열기(서버에 모인 세션의 id) */
export type DirectOpen = { on: string | null; open: (id: string) => void };

export function DirectSessionItem({
  session: s,
  as,
  directs,
}: {
  session: DirectSession;
  as: 'card' | 'row';
  directs: DirectOpen;
}) {
  const { ownerOf } = useTeam();
  const opening = useAction();
  const on = directs.on === s.session;
  const [missing, setMissing] = useState(false);
  const owner = ownerOf(s.ownerId);
  const same = as === 'card' ? overlapText(s.overlaps, ownerOf) : null;

  async function open() {
    const query = new URLSearchParams({ tool: s.tool, session: s.session });
    const reply = await opening.run('open', () =>
      api<SessionSource>('GET', `/api/sessions/source?${query}`),
    );
    if (!reply?.ok) return;
    if (reply.data.id) directs.open(reply.data.id);
    else setMissing(true);
  }

  const top = (
    <span className="work-row-top">
      <WorkDot state={directState(s.state) ?? 'ok'} />
      <b className={as === 'row' ? 'clamp-1' : undefined}>{directTitle(s)}</b>
      {as === 'row' && <span className="work-chip">{s.hub}</span>}
    </span>
  );
  const text = (
    <small className={s.state === 'wait' ? 'work-ask clamp-1' : 'clamp-1'}>
      {DIRECT_TEXT[s.state]}
    </small>
  );
  const chip = <span className="work-chip">직접 연 세션</span>;
  const note = (missing || opening.problem) && (
    <small className="work-direct-note" role="status">
      {opening.problem ?? '아직 모이지 않은 세션이에요. 그 컴퓨터의 터미널에서 이어 가세요'}
    </small>
  );
  return (
    <button
      type="button"
      className={as === 'card' ? 'work-card' : on ? 'work-row on' : 'work-row'}
      aria-current={on ? 'true' : undefined}
      data-as={as === 'row' ? 'code' : undefined}
      disabled={opening.busy !== null}
      onClick={() => void open()}
    >
      {top}
      <span className={as === 'card' ? 'work-direct' : 'work-row-sub'}>
        {chip}
        {text}
        {as === 'row' && <time dateTime={s.at}>{ago(s.at)}</time>}
      </span>
      {same && <small className="work-ask">{same}</small>}
      {note}
      {as === 'card' && (
        <span className="work-card-foot">
          <span className="clamp-1">
            {owner ? `${owner} · ` : ''}
            {s.hub}
          </span>
          <time dateTime={s.at}>{ago(s.at)}</time>
        </span>
      )}
    </button>
  );
}
