'use client';

import { useState } from 'react';
import { useCodeChanges, useHubCopy, usePageShots } from '../../_hub/live';
import type { PageShot } from '../../_hub/types';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { taskStatusLabel, tokens, took } from '../../_task/labels';
import { useChatRivals } from '../../_task/live';
import { MarkdownText } from '../../_task/MarkdownText';
import type { ChatRival, ChatRivals as Rivals } from '../../_task/types';
import { ChatShots } from './ChatShots';
import { RivalCheck, RivalCheckBar, SaidTests } from './RivalCheck';
import { WorkDot } from './WorkRow';
import { kidState, mergeLabel } from './work-rail';
import './rivals.css';

const OPEN = ['queued', 'running', 'waiting'];

// 후보 견주기 (O4b 2026-12-23, docs/허브.md 5t): 후보마다 한 일의 요약 · 테스트 · 바뀐 파일 · 걸린 시간 · 토큰을 나란히 보고 하나를 고른다.
// 고르면 그것만 세션의 사본에 합치고, 나머지는 멈추고 브랜치만 남긴다
export function ChatRivals({
  chatId,
  turn,
  onPart,
}: {
  chatId: string;
  turn: number;
  /** 그 후보의 변경 보기 (작업 화면에서만) */
  onPart?: (copy: string) => void;
}) {
  const seen = useChatRivals(chatId, turn);
  const shots = usePageShots(chatId);
  const action = useAction();
  const d = seen.data;
  if (seen.error) return <p className="error">{seen.error}</p>;
  if (!d) return <p className="label-mono loading">불러오는 중…</p>;
  const choosing = d.open && !d.decided;
  const finished = d.rivals.find((r) => r.status === 'done' && r.copy)?.copy ?? null;
  const running = d.rivals.filter((r) => OPEN.includes(r.status)).length;

  function pick(rival: ChatRival | null) {
    const asks = rival
      ? running > 0 && `${rival.name}로 정할까요? 아직 일하는 후보 ${running}개는 멈춰요.`
      : '후보를 모두 쓰지 않을까요? 한 일은 브랜치에만 남아요.';
    if (asks && !window.confirm(asks)) return;
    void action.run(
      rival?.taskId ?? 'none',
      () =>
        api('POST', `/api/chats/${chatId}/rivals/${turn}/pick`, {
          taskId: rival?.taskId ?? null,
          version: d?.version,
        }),
      {
        done: rival ? `${rival.name}의 결과를 합쳐요` : '모두 쓰지 않기로 했어요',
        reload: seen.reload,
        conflict: '그사이 바뀌었어요. 최신 내용을 다시 읽었어요',
      },
    );
  }

  return (
    <section className="rivals" aria-label="후보 견주기">
      <p className="rivals-head">
        <b>{headOf(d, running)}</b>
        {choosing && (
          <button
            type="button"
            className="ghost small"
            disabled={action.busy !== null}
            onClick={() => pick(null)}
          >
            모두 쓰지 않기
          </button>
        )}
      </p>
      {action.problem && <p className="error">{action.problem}</p>}
      {choosing && running === 0 && d.hubId && finished && (
        <RivalCheckBar chatId={chatId} turn={turn} hubId={d.hubId} copy={finished} />
      )}
      <div className="rivals-list">
        {d.rivals.map((r, i) => (
          <RivalCard
            key={r.taskId ?? `wait:${i}`}
            rival={r}
            shots={(shots.data?.shots ?? []).filter((s) => s.rivalId && s.rivalId === r.taskId)}
            hubId={d.hubId}
            picked={d.decided && r.taskId === d.picked && r.taskId !== null}
            onShow={onPart}
            onPick={choosing && r.status === 'done' ? () => pick(r) : null}
            busy={action.busy !== null}
          />
        ))}
      </div>
    </section>
  );
}

function headOf(d: Rivals, running: number): string {
  if (d.decided) return d.picked ? '고른 후보' : '모두 쓰지 않은 후보';
  if (!d.open) return '맡긴 후보';
  return running > 0 ? `후보 ${running}개가 일하는 중` : '하나를 골라 주세요';
}

function RivalCard({
  rival: r,
  shots,
  hubId,
  picked,
  busy,
  onShow,
  onPick,
}: {
  rival: ChatRival;
  /** 이 후보가 찍은 화면 */
  shots: readonly PageShot[];
  hubId: string | null;
  picked: boolean;
  busy: boolean;
  onShow?: (copy: string) => void;
  onPick: (() => void) | null;
}) {
  const copy = r.copy;
  const facts = [
    r.seconds === null ? null : took(r.seconds),
    r.tokens > 0 ? `${tokens(r.tokens)} 토큰` : null,
  ].filter(Boolean);
  // 폴더가 남아 있는 동안만 바뀐 것을 볼 수 있다
  const kept = copy !== null && (r.merge === null || r.merge === 'conflict' || r.merge === 'left');
  return (
    <article className="rival" data-picked={picked || undefined}>
      <h4>
        <WorkDot state={kidState(r.status, r.merge)} />
        <span className="clamp-1">{r.name}</span>
        <small>{mergeLabel(r.merge) ?? taskStatusLabel(r.status)}</small>
      </h4>
      <dl>
        {facts.length > 0 && (
          <div>
            <dt>걸린 시간</dt>
            <dd>{facts.join(' · ')}</dd>
          </div>
        )}
        {r.status === 'done' && (
          <div>
            <dt>테스트</dt>
            <dd>
              {copy && hubId ? (
                <RivalCheck id={copy} hubId={hubId} said={r.tests} />
              ) : (
                <SaidTests said={r.tests} />
              )}
            </dd>
          </div>
        )}
        {kept && hubId && r.status === 'done' && (
          <div>
            <dt>변경</dt>
            <dd>
              <CopyCount id={copy} hubId={hubId} />
            </dd>
          </div>
        )}
      </dl>
      {r.error && <p className="error">{r.error}</p>}
      {r.text && <Said text={r.text} />}
      <ChatShots shots={shots} from="" until={null} />
      <div className="row">
        {onPick && (
          <button type="button" className="cta small fit" disabled={busy} onClick={onPick}>
            이걸로 고르기
          </button>
        )}
        {kept && onShow && (
          <button type="button" className="ghost small" onClick={() => onShow(copy)}>
            변경 보기
          </button>
        )}
      </div>
    </article>
  );
}

/** 후보의 답: 네 줄까지, 펼칠 수 있게 */
function Said({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 160 || text.trim().split('\n').length > 4;
  return (
    <>
      <div className={long && !open ? 'rival-said fold' : 'rival-said'}>
        <MarkdownText text={text} />
      </div>
      {long && (
        <button type="button" className="ghost small fit" onClick={() => setOpen(!open)}>
          {open ? '접기' : '펼치기'}
        </button>
      )}
    </>
  );
}

/** 시작한 커밋 뒤로 바뀐 파일 수와 줄 수 (그 컴퓨터의 앱이 그때 센다) */
function CopyCount({ id, hubId }: { id: string; hubId: string }) {
  const copy = useHubCopy(id, hubId);
  if (copy.error) return <>{copy.error}</>;
  if (!copy.data?.path) return <>세는 중…</>;
  return <DirCount hubId={hubId} dir={copy.data.path} since={copy.data.base} />;
}

function DirCount({ hubId, dir, since }: { hubId: string; dir: string; since: string | null }) {
  const { data, error } = useCodeChanges(hubId, dir, since);
  if (error) return <>{error}</>;
  if (!data) return <>세는 중…</>;
  const sum = (side: 'plus' | 'minus') => data.files.reduce((n, f) => n + (f[side] ?? 0), 0);
  return (
    <>
      파일 {data.files.length}
      {data.more ? '개 넘게' : '개'} · <span className="rival-plus">+{sum('plus')}</span>{' '}
      <span className="rival-minus">−{sum('minus')}</span>
    </>
  );
}
