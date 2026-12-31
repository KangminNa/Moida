'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { tokens } from '../../_task/labels';
import { scheduleLabel } from '../../_task/schedule-label';
import type { ChatDetail } from '../../_task/types';
import { Tick } from '../../_ui/Tick';
import { CHAT_HREF } from '../menu';
import { ChatBudget } from './ChatBudget';
import { ChatCost } from './ChatCost';
import { ChatHead } from './ChatHead';
import { ChatMore } from './ChatMore';
import { ChatPauseButton } from './ChatPauseButton';
import { ChatRuntimeForm } from './ChatRuntimeForm';

/** 끝난 마지막 회차가 물은 것이 남았는가 (ChatAskPanel의 카드가 보이는 때, O1): "다 했어요" 대신 답을 기다린다고 보인다 */
function asksMe(d: ChatDetail): boolean {
  const last = d.turns.at(-1);
  if (d.state !== 'done' || !last) return false;
  return Boolean(last.brief || last.drafts || (last.projectOffer && !d.chat.projectId));
}

/** 기기가 연 대화의 표시: 쓰던 도구에서 맡겼으면 그 이름 (A2) */
function askedFrom(tool: string | null): string {
  if (tool === null) return '기기에서';
  if (tool === 'app') return '앱에서 맡김';
  return `${tool === 'codex' ? 'Codex' : 'Claude Code'}에서 맡김`;
}

/** 도는 상태 (멈추기가 보인다) */
const RUNNING = ['working'];

// 대화 머리 한 줄 (작업 화면 다시 그리기 2026-12-18): 이름 · 상태 · 멈추기 · 잠깐 멈춤 · 한도, 나머지는 ⋯ 메뉴
// (토큰 · 비용 · 자동화 · 모델 이름 · 멈춤 기준 · 휴지통으로). 모델 · 생각 · 컴퓨터는 입력 칸에서 고른다 (ChatPicks · ChatTargetPick)
export function ChatTop({
  d,
  reload,
  onGone,
  tool,
  tuneBusy,
  onTune,
  readOnly = false,
}: {
  d: ChatDetail;
  reload: () => unknown;
  /** 휴지통으로 보낸 뒤: 옆 칸이면 칸만 닫는다 (없으면 대화 첫 화면으로) */
  onGone?: () => void;
  /** 맡은 에이전트의 도구 (모르면 null: 실행 설정을 감춘다) */
  tool: string | null;
  /** 남의 세션 (O5a): 이름과 상태만, 바꾸는 단추는 없다 */
  readOnly?: boolean;
  tuneBusy: boolean;
  onTune: (body: { model: string | null; effort: string | null; stop_mode?: string }) => void;
}) {
  const stopping = useAction();
  const trashing = useAction();
  const router = useRouter();
  const id = d.chat.id;
  const stopped = d.state === 'failed' && d.turns.at(-1)?.status === 'cancelled';

  // 결과 카드가 기다리는 중이면 멈추기가 그 카드까지 취소한다: 고르기 전의 결과를 한 번에 잃지 않게 묻는다
  const stop = () =>
    (!d.card || window.confirm('멈출까요? 기다리는 결과 카드도 함께 취소돼요')) &&
    stopping.run('stop', () => api('POST', `/api/chats/${id}/stop`, { version: d.chat.version }), {
      done: '멈췄어요',
      reload,
      conflict: '그사이 바뀐 대화예요. 최신 내용을 다시 읽었어요',
    });

  /** 휴지통으로 (2026-11-19 휴지통 A): 도는 일은 멈추고 목록에서 빠진다. 대화 휴지통에서 복원한다 */
  const trash = async () => {
    if (!window.confirm('휴지통으로 보낼까요? 도는 일은 멈춰요. 휴지통에서 복원할 수 있어요'))
      return;
    const send = () => api('POST', `/api/chats/${id}/trash`, { version: d.chat.version });
    const reply = await trashing.run('trash', send, {
      done: '휴지통으로 보냈어요',
      conflict: '그사이 바뀐 대화예요. 최신 내용을 다시 읽었어요',
      reload,
    });
    if (!reply?.ok) return;
    if (onGone) onGone();
    else router.replace(CHAT_HREF);
  };

  return (
    <>
      <header className="chat-top">
        <ChatHead
          chat={d.chat}
          state={asksMe(d) ? 'asking' : stopped ? 'stopped' : d.state}
          since={d.turns.at(-1)?.createdAt ?? null}
          onChanged={reload}
          readOnly={readOnly}
        />
        {!readOnly && (RUNNING.includes(d.state) || d.card) && (
          <button
            type="button"
            className="ghost small"
            disabled={stopping.busy !== null}
            onClick={stop}
          >
            {stopping.busy ? '멈추는 중' : '멈추기'}
          </button>
        )}
        {!readOnly && <ChatPauseButton detail={d} onChanged={reload} />}
        <ChatBudget percent={d.usage.budget} />
        <ChatMore>
          {d.usage.tokens > 0 && (
            <small
              className="chat-tokens"
              title="이 대화의 일이 쓴 토큰 (설정 › AI 한도와 같은 수)"
            >
              토큰 <Tick value={tokens(d.usage.tokens)} />
            </small>
          )}
          <ChatCost chatId={id} />
          {d.chat.deviceId && <span className="pill">{askedFrom(d.chat.askedFrom)}</span>}
          {d.automations.map((a) => (
            <Link key={a.id} className="pill" href="/admin/schedules" title={a.title}>
              자동화 · {scheduleLabel(a)}
            </Link>
          ))}
          {tool && !readOnly && (
            <ChatRuntimeForm
              key={d.chat.version}
              tool={tool}
              chat={d.chat}
              busy={tuneBusy}
              onSubmit={onTune}
            />
          )}
          {!readOnly && (
            <button
              type="button"
              className="ghost small"
              disabled={trashing.busy !== null}
              onClick={trash}
            >
              휴지통으로
            </button>
          )}
        </ChatMore>
      </header>
      {stopping.problem && <p className="error">{stopping.problem}</p>}
      {trashing.problem && <p className="error">{trashing.problem}</p>}
    </>
  );
}
