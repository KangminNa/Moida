'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useMe } from '../../_account/live';
import { api, uploadFile } from '../../_lib/client-api';
import { SHRINK, shrinkImage } from '../../_lib/image-shrink';
import { useAction } from '../../_lib/use-action';
import { useLive, useLiveValue } from '../../_lib/use-live';
import { CardSettled, type Settled, settledOf } from '../../_task/CardSettled';
import { ChatCardForm } from '../../_task/ChatCardForm';
import { tokens } from '../../_task/labels';
import { CHAT_DETAIL_TOPICS, CHAT_LOG_TOPICS, useLead } from '../../_task/live';
import { scheduleLabel } from '../../_task/schedule-label';
import type { Chat, ChatDetail, ChatNews, OutputSaved } from '../../_task/types';
import { Tick } from '../../_ui/Tick';
import { CHAT_HREF } from '../menu';
import { ChatAskPanel } from './ChatAskPanel';
import { useChatTasks } from './ChatBrowser';
import { ChatBudget } from './ChatBudget';
import { ChatCost } from './ChatCost';
import { changeMessage, type Decision } from './ChatDecisions';
import { ChatForm, type ChatMessageBody } from './ChatForm';
import { ChatHead } from './ChatHead';
import { ChatMore } from './ChatMore';
import { ChatPauseButton } from './ChatPauseButton';
import type { RefChoice } from './ChatRefs';
import { ChatRuntimeForm } from './ChatRuntimeForm';
import { ChatTeamPanel } from './ChatTeamPanel';
import { ChatTurns } from './ChatTurns';
import { PHOTO_TYPES } from './chat-photos';

/** 도는 상태 (멈추기가 보인다) */
const RUNNING = ['working'];
/** 끝나지 않은 회차 작업의 상태 (이때 보내면 덧붙인 말) */
const TURN_OPEN = ['queued', 'running', 'waiting'];

// 대화 하나 (2차 1-5, ChatGPT · Claude 같은 모양): 가운데 주고받음, 아래 입력 칸 하나.
// 에이전트가 일하는 동안에는 오른쪽에 "에이전트가 동시에 일하는 중" 칸이 붙는다 (ChatTeamPanel, 좁은 화면에서는 숨긴다).
// 상대는 늘 Moda 에이전트 (O-2): 에이전트에게 나눠 맡기고, 승인은 결과 카드 하나로 정한다 (2차 2단계).
// 일하는 중에도 보낸다: 덧붙인 말이 되고 Moda가 짧게 답한다 (2차 1-1). 신호가 오면 다시 읽는다.
// 콘솔 U4a부터 Moda 화면(ModaThread)이 감싸고, 입력 위에 이어 말할 프로젝트 칩(chips)을 둔다
export function ChatThreadPanel({
  id,
  onGone,
  prepare,
  chips,
}: {
  id: string;
  /** 휴지통으로 보낸 뒤: 옆 칸이면 칸만 닫는다 (없으면 대화 첫 화면으로) */
  onGone?: () => void;
  /** 새 회차를 보내기 직전에 메시지를 고친다 (브라우저 창의 이 화면 참조, B3). 덧붙인 말에는 쓰지 않는다 */
  prepare?: (body: ChatMessageBody) => Promise<ChatMessageBody | null>;
  /** 입력 칸 위의 칩 줄 (Moda 화면의 프로젝트 칩, U4a) */
  chips?: ReactNode;
}) {
  // 대상(id)으로 거르지 않는다: 신호의 대상은 회차 작업 · 승인이라 대화 id가 아니다
  const detail = useLiveValue(
    `chat:${id}`,
    () => api<ChatDetail>('GET', `/api/chats/${id}`),
    CHAT_DETAIL_TOPICS,
  );
  // 진행 기록은 이 대화에서 도는 작업(회차 · 덧붙인 말의 답 · 그 아래)의 것만 다시 읽는다. 새 하위 작업은
  // 작업 신호(task.task.changed)로 다시 읽어 목록에 들어온다
  useLive(CHAT_LOG_TOPICS, detail.reload, detail.data?.team.map((t) => t.taskId) ?? []);
  // 대화 옆 칸 브라우저 화면이 이 대화의 일의 탭만 고르고, 브라우저 일을 맡기자마자 열리게 (2026-11-30 · 12-01)
  useChatTasks(id, detail.data?.team ?? []);
  const me = useMe();
  const sending = useAction();
  const cancelling = useAction();
  const deciding = useAction();
  const stopping = useAction();
  const trashing = useAction();
  const router = useRouter();
  const tuning = useAction();
  const uploading = useAction();
  const hurrying = useAction();
  const waking = useAction();
  const lead = useLead();
  /** 응답을 못 받아 다시 보내도 메시지가 한 번만 가게 (보낸 뒤에만 바꾼다) */
  const requestId = useRef('');
  if (!requestId.current) requestId.current = crypto.randomUUID();
  /** 보낸 횟수: 보내면 폼을 새로 만들어 칸을 비운다 (소식이 와도 쓰던 글은 그대로) */
  const [sent, setSent] = useState(0);
  /** 이 화면에서 정한 마지막 결과 카드 (다음 말을 보내면 지운다) */
  const [settled, setSettled] = useState<Settled | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const d = detail.data;

  // 새 회차 · 답 · 카드가 오면 맨 아래로
  // biome-ignore lint/correctness/useExhaustiveDependencies: 주고받음의 길이와 상태가 바뀔 때만
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [d?.turns.length, d?.turns.at(-1)?.status, d?.news.length, d?.state, d?.card?.id]);

  if (!d)
    return detail.status === 404 ? (
      <p className="rows-empty">찾을 수 없는 대화</p>
    ) : detail.error ? (
      <p className="error">{detail.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );

  // 상대가 없으면(O-2 전에 맡기 전이던 대화) 보내는 말에 대표가 맡는다
  const { partner } = d;
  const blocked = partner?.paused ? 'Moda를 멈췄어요. 설정 › AI에서 다시 시작해요' : null;
  const hint =
    d.state === 'working' ? '일하는 중. 보내면 덧붙인 말이 되고 짧게 답해요 (회차마다 5개)' : null;

  async function send(typed: ChatMessageBody): Promise<boolean> {
    // 참조는 새 회차에만 (일하는 중의 덧붙인 말은 서버가 422)
    const body = prepare && refsEnabled ? await prepare(typed) : typed;
    if (!body) return false;
    const reply = await sending.run(
      'send',
      () =>
        api<Chat>('POST', `/api/chats/${id}/messages`, {
          requestId: requestId.current,
          version: d?.chat.version,
          ...body,
        }),
      { reload: detail.reload, conflict: '그사이 바뀐 대화예요. 최신 내용을 다시 읽었어요' },
    );
    if (!reply?.ok) return false;
    requestId.current = crypto.randomUUID();
    setSent((n) => n + 1);
    setSettled(null);
    return true;
  }
  /** 판단 바꾸기 (L1): 덧붙인 말로 보내고, 회차가 에이전트를 기다리는 중이면 먼저 깨워 대표가 그 단계부터 다시 맡기게 한다 */
  async function changeDecision(news: ChatNews, decision: Decision, change: string) {
    const turn = d?.turns.at(-1);
    if (!(await send({ message: changeMessage(news, decision, change) }))) return;
    if (turn?.status !== 'waiting' || turn.waitReason !== 'subtasks') return;
    await waking.run('wake', () => api('POST', `/api/tasks/${turn.taskId}/wake`), {
      done: 'Moda가 바뀐 판단으로 다시 맡겨요',
      reload: detail.reload,
    });
  }

  // 정한 카드는 접히며 빠지고 정한 것 한 줄이 남는다 (CardSettled, 2026-11-26)
  async function decide(body: { decision: string; note?: string; picked?: string[] }) {
    const card = d?.card;
    if (!card) return;
    const reply = await deciding.run(
      'decide',
      () => api('POST', `/api/approvals/${card.id}/decide`, { version: card.version, ...body }),
      {
        done: body.decision === 'approve' ? '고른 것만 남겼어요' : '정했어요',
        reload: detail.reload,
        conflict: '그사이 카드에 항목이 더해졌어요. 다시 골라요',
      },
    );
    if (reply?.ok) setSettled(settledOf(card, body));
  }

  // 결과 카드가 기다리는 중이면 멈추기가 그 카드까지 취소한다: 고르기 전의 결과를 한 번에 잃지 않게 묻는다
  const stop = () =>
    (!d.card || window.confirm('멈출까요? 기다리는 결과 카드도 함께 취소돼요')) &&
    stopping.run('stop', () => api('POST', `/api/chats/${id}/stop`, { version: d.chat.version }), {
      done: '멈췄어요',
      reload: detail.reload,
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
      reload: detail.reload,
    });
    if (!reply?.ok) return;
    if (onGone) onGone();
    else router.replace(CHAT_HREF);
  };

  /** 에이전트를 기다리는 작업을 지금까지의 결과로 마무리하게 깨운다 (에이전트 기다리기) */
  const hurry = (taskId: string) =>
    hurrying.run(`hurry:${taskId}`, () => api('POST', `/api/tasks/${taskId}/hurry`), {
      done: '지금까지의 결과로 답하게 했어요',
      reload: detail.reload,
    });

  const tune = (body: { model: string | null; effort: string | null; stop_mode?: string }) =>
    tuning.run(
      'tune',
      () => api('PATCH', `/api/chats/${id}`, { version: d.chat.version, ...body }),
      {
        done: body.stop_mode ? '멈춤 기준을 바꿨어요' : '이 대화의 모델을 바꿨어요',
        reload: detail.reload,
        conflict: '그사이 바뀐 대화예요. 최신 내용을 다시 읽었어요',
      },
    );

  /** 파일을 올려 결과물로 만들고 참조로 넣는다 (올린 파일은 보관함의 결과물이 된다) */
  async function upload(picked: File): Promise<RefChoice | null> {
    // 사진이면 줄여서 올린다 (긴 변 2048px · WebP, 위치 정보 빠짐). 사진이 아닌 파일은 그대로
    const file = await shrinkImage(picked, SHRINK.photo);
    const reply = await uploading.run('upload', () =>
      uploadFile<OutputSaved>(
        `/api/outputs/files?name=${encodeURIComponent(file.name)}`,
        file,
        'application/octet-stream',
      ),
    );
    if (!reply?.ok) return null;
    return {
      kind: 'output',
      id: reply.data.id,
      title: file.name,
      url: null,
      browser: false,
      // 사진은 서버가 앞부분으로 알아본 그림만 (이름으로 정한 SVG는 아니다)
      image: PHOTO_TYPES.includes(reply.data.mime),
    };
  }

  const tool = lead.data?.lead?.id === d.chat.agentId ? lead.data.lead.tool : null;
  const last = d.turns.at(-1);
  // 참조는 새 회차에만: 앞 회차가 끝나지 않았거나 맡기 전이면 덧붙인 말이라 받지 않는다 (서버 ChatHistory.waiting과 같은 규칙)
  const refsEnabled = !!partner && !TURN_OPEN.includes(d.turns.at(-1)?.status ?? '');

  const cancel = (taskId: string, version: number) =>
    cancelling.run(taskId, () => api('POST', `/api/tasks/${taskId}/cancel`, { version }), {
      done: '답을 멈췄어요',
      reload: detail.reload,
      conflict: '이미 바뀐 작업이에요. 최신 내용을 다시 읽었어요',
    });

  return (
    <div className="chat-split">
      <div className="chat-page">
        <header className="chat-top">
          <ChatHead chat={d.chat} onChanged={detail.reload} />
          {(RUNNING.includes(d.state) || d.card) && (
            <button
              type="button"
              className="ghost small"
              disabled={stopping.busy !== null}
              onClick={stop}
            >
              {stopping.busy ? '멈추는 중' : '멈추기'}
            </button>
          )}
          <ChatPauseButton detail={d} onChanged={detail.reload} />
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
            <ChatCost chatId={d.chat.id} />
            {d.chat.deviceId && <span className="pill">기기에서</span>}
            {d.automations.map((a) => (
              <Link key={a.id} className="pill" href="/admin/schedules" title={a.title}>
                자동화 · {scheduleLabel(a)}
              </Link>
            ))}
            {tool && (
              <ChatRuntimeForm
                key={d.chat.version}
                tool={tool}
                chat={d.chat}
                busy={tuning.busy !== null}
                onSubmit={tune}
              />
            )}
            <button
              type="button"
              className="ghost small"
              disabled={trashing.busy !== null}
              onClick={trash}
            >
              휴지통으로
            </button>
          </ChatMore>
        </header>
        {detail.error && <p className="error">{detail.error}</p>}
        {stopping.problem && <p className="error">{stopping.problem}</p>}
        {trashing.problem && <p className="error">{trashing.problem}</p>}
        {tuning.problem && <p className="error">{tuning.problem}</p>}
        <ChatTurns
          chatId={d.chat.id}
          roomId={d.chat.roomId}
          turns={d.turns}
          usage={d.usage.turns}
          news={d.news}
          pending={d.chat.pending}
          pendingRefs={d.chat.pendingRefs}
          me={me.data?.name ?? '관리자'}
          partner={partner?.name ?? null}
          deliver={d.chat.deliver}
          busy={cancelling.busy}
          onCancel={cancel}
          changing={sending.busy !== null || waking.busy !== null}
          onChangeDecision={changeDecision}
          best={d.card?.gate?.best ?? null}
        />
        {waking.problem && <p className="error">{waking.problem}</p>}
        {cancelling.problem && <p className="error">{cancelling.problem}</p>}
        {/* 목표 확인 질문 · 시안 고르기: 마지막 회차가 묻고 끝났으면 */}
        <ChatAskPanel chat={d.chat} turn={last} sending={sending.busy !== null} send={send} />
        {d.card ? (
          <ChatCardForm
            key={`${d.card.id}:${d.card.version}`}
            card={d.card}
            busy={deciding.busy !== null}
            problem={deciding.problem}
            onDecide={decide}
          />
        ) : (
          settled && <CardSettled key={settled.card.id} settled={settled} />
        )}
        {chips}
        <ChatForm
          key={sent}
          busy={sending.busy !== null}
          problem={sending.problem ?? uploading.problem}
          blocked={blocked}
          hint={hint}
          refsEnabled={refsEnabled}
          onUpload={upload}
          onSubmit={send}
        />
        {/* 입력 칸 아래: 여기로 내리면 입력 칸이 마지막 말풍선을 가리지 않는다 */}
        <div ref={bottom} />
      </div>
      <ChatTeamPanel
        team={d.team}
        busy={hurrying.busy}
        problem={hurrying.problem}
        onHurry={hurry}
      />
    </div>
  );
}
