'use client';

import { type ReactNode, useRef, useState } from 'react';
import { useMe } from '../../_account/live';
import { useTeam } from '../../_account/team';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { useLive, useLiveValue } from '../../_lib/use-live';
import { useChatSessionUses } from '../../_session/live';
import { CardSettled, type Settled, settledOf } from '../../_task/CardSettled';
import { ChatCardForm } from '../../_task/ChatCardForm';
import { useChatLive } from '../../_task/chat-live';
import { CHAT_DETAIL_TOPICS, CHAT_LOG_TOPICS, useLead } from '../../_task/live';
import type { Chat, ChatDetail, ChatNews } from '../../_task/types';
import { ChatAskPanel } from './ChatAskPanel';
import { useChatTasks } from './ChatBrowser';
import { changeMessage, type Decision } from './ChatDecisions';
import { ChatFolderPick } from './ChatFolderPick';
import { ChatForm, type ChatMessageBody, type SlashItem } from './ChatForm';
import { ChatPicks } from './ChatPicks';
import { ChatShareAsks } from './ChatShareAsks';
import { ChatTargetPick } from './ChatTargetPick';
import { ChatTeamPanel } from './ChatTeamPanel';
import { ChatTop } from './ChatTop';
import { ChatTurns } from './ChatTurns';
import { useFollowBottom } from './chat-scroll';
import { useChatUpload } from './chat-upload';
import { checkPlace, RivalPick, RivalToggle } from './RivalPick';
import { type RivalWish, rivalProblem } from './rival-wish';
import { TakeLines, TakeOver } from './TakeOver';
import { WorkCopyWait } from './WorkCopy';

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
  slash,
  onPart,
  onPick,
}: {
  id: string;
  /** 다른 세션을 연다 (작업 화면의 탭, O5c) */
  onPick?: (id: string) => void;
  /** 후보의 사본에서 바뀐 것 보기 (작업 화면, O4b) */
  onPart?: (copy: string) => void;
  /** 휴지통으로 보낸 뒤: 옆 칸이면 칸만 닫는다 (없으면 대화 첫 화면으로) */
  onGone?: () => void;
  /**
   * 보내기 직전에 메시지를 고친다. null이면 보내지 않는다. fresh는 새 회차인가 (브라우저 창의 이 화면 참조 B3는 새 회차에만,
   * 작업 화면의 빗금 명령 C2는 늘)
   */
  prepare?: (body: ChatMessageBody, fresh: boolean) => Promise<ChatMessageBody | null>;
  /** 입력 칸 위의 칩 줄 (Moda 화면의 프로젝트 칩, U4a) */
  chips?: ReactNode;
  /** 입력 칸에 / 를 치면 뜨는 명령 목록 (작업 화면) */
  slash?: readonly SlashItem[];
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
  const team = useTeam();
  const sending = useAction();
  const cancelling = useAction();
  const deciding = useAction();
  const tuning = useAction();
  const uploading = useChatUpload();
  const hurrying = useAction();
  const waking = useAction();
  const lead = useLead();
  /** 다음 말을 후보 여럿에게 (O4b). null이면 하나에게 */
  const [rivals, setRivals] = useState<RivalWish[] | null>(null);
  /** 응답을 못 받아 다시 보내도 메시지가 한 번만 가게 (보낸 뒤에만 바꾼다) */
  const requestId = useRef('');
  if (!requestId.current) requestId.current = crypto.randomUUID();
  /** 보낸 횟수: 보내면 폼을 새로 만들어 칸을 비운다 (소식이 와도 쓰던 글은 그대로) */
  const [sent, setSent] = useState(0);
  /** 이 화면에서 정한 마지막 결과 카드 (다음 말을 보내면 지운다) */
  const [settled, setSettled] = useState<Settled | null>(null);
  const d = detail.data;
  // 실시간 보기 (2026-12-10): 일하는 동안만 연다
  const live = useChatLive(id, RUNNING.includes(d?.state ?? ''));
  // 본 지난 세션 (C2): 회차가 늘거나 끝날 때 다시 읽는다
  const seen = useChatSessionUses(
    id,
    `${d?.turns.length ?? 0}:${d?.turns.at(-1)?.finishedAt ?? ''}`,
  );
  // 새 회차 · 답 · 카드 · 쓰는 중인 답이 오면 맨 아래로. 위로 올려 읽는 중이면 "새 메시지"만 띄운다
  const follow = useFollowBottom(
    [
      d?.turns.length,
      d?.turns.at(-1)?.status,
      d?.news.length,
      d?.state,
      d?.card?.id,
      ...live.map((t) => `${t.text.length}:${t.doing}`),
    ].join('|'),
  );

  if (!d)
    return detail.status === 404 ? (
      <p className="rows-empty">찾을 수 없는 대화</p>
    ) : detail.error ? (
      <p className="error">{detail.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );

  // 남의 세션은 읽기만 (O5a, docs/팀.md). 작업 하나씩의 취소 · 깨우기 · 후보는 관리자만
  const mine = team.mine(d.chat.ownerId);
  const steer = mine && team.admin;
  const owner = team.ownerOf(d.chat.ownerId);
  // 상대가 없으면(O-2 전에 맡기 전이던 대화) 보내는 말에 대표가 맡는다
  const { partner } = d;
  const blocked = partner?.paused
    ? 'Moda를 멈췄어요. 설정 › AI에서 다시 시작해요'
    : d.turns.at(-1)?.waitReason === 'pick'
      ? '후보를 고르면 이어서 보낼 수 있어요'
      : null;
  const hint =
    d.state === 'working'
      ? '일하는 중. Enter는 덧붙이기(회차마다 5개), ⌥Enter는 하던 일을 멈추고 이 말로 바꾸기'
      : null;

  // 참조는 새 회차에만: 앞 회차가 끝나지 않았거나 맡기 전이면 덧붙인 말이라 받지 않는다 (서버 ChatHistory.waiting과 같은 규칙)
  const refsEnabled = !!partner && !TURN_OPEN.includes(d.turns.at(-1)?.status ?? '');
  // 후보는 사본에서 일하는 세션의 새 회차에만
  const rivalsOn = steer && refsEnabled && d.chat.copy?.ready === true;
  const asRivals = rivalsOn ? rivals : null;

  /** redirect (H4h): 하던 회차를 멈추고 이 말로 새 회차를 연다. 참조는 싣지 않는다 */
  async function send(typed: ChatMessageBody, redirect = false): Promise<boolean> {
    // 참조는 새 회차에만 (일하는 중의 덧붙인 말은 서버가 422)
    const body = redirect
      ? { message: typed.message }
      : prepare
        ? await prepare(typed, refsEnabled)
        : typed;
    if (!body || (asRivals && rivalProblem(asRivals))) return false;
    const path = redirect ? 'redirect' : 'messages';
    const reply = await sending.run(
      'send',
      () =>
        api<Chat>('POST', `/api/chats/${id}/${path}`, {
          requestId: requestId.current,
          version: d?.chat.version,
          ...body,
          ...(asRivals && !redirect ? { rivals: asRivals } : {}),
        }),
      { reload: detail.reload, conflict: '그사이 바뀐 대화예요. 최신 내용을 다시 읽었어요' },
    );
    if (!reply?.ok) return false;
    requestId.current = crypto.randomUUID();
    setSent((n) => n + 1);
    setSettled(null);
    setRivals(null);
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

  const tool = lead.data?.lead?.id === d.chat.agentId ? lead.data.lead.tool : null;
  const last = d.turns.at(-1);

  const cancel = (taskId: string, version: number) =>
    cancelling.run(taskId, () => api('POST', `/api/tasks/${taskId}/cancel`, { version }), {
      done: '답을 멈췄어요',
      reload: detail.reload,
      conflict: '이미 바뀐 작업이에요. 최신 내용을 다시 읽었어요',
    });

  return (
    <div className="chat-split">
      <div className="chat-page">
        <ChatTop
          d={d}
          reload={detail.reload}
          onGone={onGone}
          tool={tool}
          tuneBusy={tuning.busy !== null}
          onTune={tune}
          readOnly={!mine}
        />
        <TakeLines from={{ chatId: id }} onPick={onPick} />
        {detail.error && <p className="error">{detail.error}</p>}
        {tuning.problem && <p className="error">{tuning.problem}</p>}
        <ChatTurns
          chatId={d.chat.id}
          turns={d.turns}
          usage={d.usage.turns}
          news={d.news}
          pending={d.chat.pending}
          pendingRefs={d.chat.pendingRefs}
          me={owner ?? me.data?.name ?? '나'}
          partner={partner?.name ?? null}
          deliver={d.chat.deliver}
          busy={cancelling.busy}
          onCancel={steer ? cancel : null}
          changing={sending.busy !== null || waking.busy !== null}
          onChangeDecision={steer ? changeDecision : null}
          best={d.card?.gate?.best ?? null}
          live={live}
          plan={seen.data}
          onPlanChanged={seen.reload}
          onPart={onPart}
        />
        {waking.problem && <p className="error">{waking.problem}</p>}
        {cancelling.problem && <p className="error">{cancelling.problem}</p>}
        {mine ? (
          <>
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
            <ChatShareAsks
              chatId={id}
              since={last?.createdAt ?? null}
              busy={sending.busy !== null}
              onContinue={(message) => send({ message })}
            />
            <WorkCopyWait chat={d.chat} />
            {chips}
            <ChatForm
              above={
                asRivals && (
                  <RivalPick
                    rows={asRivals}
                    place={checkPlace(d.chat.targetHubId, d.chat.workDir, d.chat.projectId)}
                    onChange={setRivals}
                  />
                )
              }
              key={sent}
              busy={sending.busy !== null}
              problem={sending.problem ?? uploading.problem ?? (asRivals && rivalProblem(asRivals))}
              blocked={blocked}
              hint={hint}
              refsEnabled={refsEnabled}
              onUpload={team.admin ? uploading.upload : null}
              onSubmit={send}
              onRedirect={d.state === 'working' ? (body) => send(body, true) : null}
              slash={slash}
              tools={
                <>
                  <ChatTargetPick chat={d.chat} moda={d.computerModa} onChanged={detail.reload} />
                  <ChatFolderPick chat={d.chat} onChanged={detail.reload} />
                  {tool && (
                    <ChatPicks
                      tool={tool}
                      chat={d.chat}
                      busy={tuning.busy !== null}
                      onSubmit={tune}
                    />
                  )}
                  {rivalsOn && <RivalToggle rows={rivals} tool={tool} onChange={setRivals} />}
                </>
              }
            />
          </>
        ) : (
          <TakeOver from={{ chatId: id }} owner={owner} onPick={onPick} />
        )}
        {follow.unseen && (
          <button type="button" className="chat-jump" onClick={follow.jump}>
            새 메시지 ↓
          </button>
        )}
        {/* 입력 칸 아래: 여기로 내리면 입력 칸이 마지막 말풍선을 가리지 않는다 */}
        <div ref={follow.ref} />
      </div>
      <ChatTeamPanel
        team={d.team}
        busy={hurrying.busy}
        problem={hurrying.problem}
        onHurry={steer ? hurry : null}
      />
    </div>
  );
}
