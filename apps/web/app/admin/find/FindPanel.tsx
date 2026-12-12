'use client';

import Link from 'next/link';
import { api } from '../../_lib/client-api';
import { ago } from '../../_lib/time-ago';
import { useAction } from '../../_lib/use-action';
import { useLive, useLiveValue } from '../../_lib/use-live';
import { chatDraftHref } from '../../_task/chat-draft';
import type { WebFind, WebFindCard } from '../../_task/types';
import { ModaFace } from '../../_ui/ModaFace';
import type { BasketItem } from '../../_vault/types';
import { HOME_HREF } from '../menu';
import { FindCards } from './FindCards';
import { FindChips } from './FindChips';
import { FindForm } from './FindForm';
import { FindSide } from './FindSide';
import { useFindStart } from './find-start';
import { STATE_LABELS } from './find-states';
import './find.css';

/** 대화로 넘기는 카드 수 */
const HAND_ON = 8;

/** 결과를 대화로 이어 갈 첫 말 */
function handOnText(find: WebFind): string {
  const cards = find.result?.cards ?? [];
  const lines = cards.slice(0, HAND_ON).map((c) => `- ${c.title} — ${c.url}`);
  return [`"${find.q}" 찾은 결과로 이어서 해 줘`, find.result?.summary ?? '', ...lines]
    .filter(Boolean)
    .join('\n');
}

/** 진행 한 줄 */
function progressOf(find: WebFind): string {
  const read = (find.result?.sources ?? []).reduce((n, s) => n + s.read, 0);
  const cards = find.result?.cards.length ?? 0;
  if (find.state === 'done')
    return `다 됨 · ${read}곳 읽음 · ${ago(find.doneAt ?? find.updatedAt)}`;
  if (find.state === 'failed') return '멈춤 · 실행 기록에서 까닭 보기';
  if (find.state === 'queued') return '맡을 리서치 에이전트를 기다리는 중';
  const now = find.step ? ` · ${find.step}` : '';
  return `찾는 중${now} · 지금까지 맞는 곳 ${cards}곳`;
}

// 찾기 결과 (2026-12-12, 사용자 "브라우저 결과를 요약해 원하는 정보만 필터링"): 리서처 에이전트가 서버 브라우저로
// 구글 · 네이버 · 유튜브 등을 읽고 조건에 맞는 곳만 카드로 낸다. 결과는 나눠 오므로 신호마다 다시 읽는다.
// 조건 칩을 고치거나 넓혀 보기를 누르면 새 찾기다 (닫힌 결과는 바뀌지 않는다)
export function FindPanel({ id }: { id: string | null }) {
  const finder = useFindStart();
  const scrap = useAction();
  const find = useLiveValue<WebFind | null>(
    `web-find:${id ?? 'none'}`,
    async () =>
      id ? api<WebFind>('GET', `/api/web-finds/${id}`) : { ok: true as const, data: null },
    ['task.web_find.changed'],
    id ?? undefined,
  );
  const f = find.data;
  // 일의 상태 · 실행 기록은 그 일의 신호만 따라간다 (실행 기록은 자주 온다)
  useLive(['task.task.changed', 'task.event.added'], find.reload, f?.taskId ? [f.taskId] : []);

  const running = f?.state === 'running' || f?.state === 'queued';
  const chips = f
    ? f.conditions.length > 0
      ? f.conditions.map((text) => ({ text, assumed: false }))
      : (f.result?.conditions ?? []).map((c) => ({ text: c.text, assumed: c.assumed }))
    : [];

  function save(card: WebFindCard) {
    void scrap.run(
      card.url,
      () =>
        api<BasketItem>('POST', '/api/basket/items', {
          requestId: crypto.randomUUID(),
          kind: 'link',
          title: card.title,
          url: card.url,
        }),
      { done: '스크랩에 추가했어요' },
    );
  }

  return (
    <div className="find">
      <header className="find-top">
        <Link className="find-brand" href={HOME_HREF} aria-label="첫 화면">
          <ModaFace size={32} />
          <span>Moida</span>
        </Link>
        <FindForm
          key={f?.q ?? ''}
          initialQ={f?.q ?? ''}
          busy={finder.busy}
          onSubmit={(q) => void finder.start(q)}
        />
        {f && (
          <Link className="cta" href={chatDraftHref(f.q)}>
            Moda에게 맡기기
          </Link>
        )}
      </header>
      {f && (
        <FindChips
          key={chips.map((c) => c.text).join('\n')}
          chips={chips}
          busy={finder.busy}
          onChange={(next) => void finder.start(f.q, next)}
        />
      )}
      {(finder.problem ?? scrap.problem) && (
        <p className="error">{finder.problem ?? scrap.problem}</p>
      )}
      <div className="find-grid">
        <main>
          {find.error && <p className="error">{find.error}</p>}
          {id && !f && !find.error && <p className="label-mono loading">불러오는 중…</p>}
          {!id && (
            <p className="note">
              찾을 말을 쓰고 Enter. 리서치 에이전트가 서버 브라우저로 읽고 맞는 것만 골라요
            </p>
          )}
          {f && (
            <>
              <p className={running ? 'find-prog run' : 'find-prog'}>
                <span className="dot" aria-hidden="true" />
                {f.state === 'failed' && f.taskId ? (
                  <Link href={`/admin/tasks/${f.taskId}`}>{progressOf(f)}</Link>
                ) : (
                  progressOf(f)
                )}
              </p>
              <section className="find-answer">
                <p className="find-answer-head">
                  <ModaFace size={22} mood={running ? 'work' : 'idle'} />
                  {f.result?.summary ? STATE_LABELS[f.state] : '다 읽으면 여기에 정리해요'}
                </p>
                {f.result?.summary && <p>{f.result.summary}</p>}
                {f.state === 'done' && (f.result?.cards.length ?? 0) > 0 && (
                  <Link className="ghost" href={chatDraftHref(handOnText(f))}>
                    이 결과로 대화 이어가기
                  </Link>
                )}
              </section>
              <FindCards
                result={f.result}
                running={running}
                busy={scrap.busy !== null || finder.busy}
                onScrap={save}
                onRelax={(text) => void finder.start(`${f.q} (${text})`)}
              />
            </>
          )}
        </main>
        <FindSide sources={f?.result?.sources ?? []} current={id} />
      </div>
    </div>
  );
}
