'use client';

import { useState } from 'react';
import { api } from '../_lib/client-api';
import { useAction } from '../_lib/use-action';
import { useLiveValue } from '../_lib/use-live';
import { Screen } from '../_plugins/installed/browser-tabs/Screen';
import { callFor } from '../_plugins/packages';
import { continueNote, helpOf } from './help-note';
import { HELP_CONTINUE_NOTE } from './labels';
import type { Approval, BrowserShot, BrowserShots } from './types';

// 같이 하기 (browser.site.help, 대상 browser_site, 2026-11-30): 사이트 일의 에이전트가 막혔거나 사람이 골라야 해서 멈췄다.
// 러너가 그 탭을 남겨 두어 카드 안 화면(패키지의 Screen, pin)에서 바로 보고 직접 할 수 있다.
//   "돌려주기"(수정 요청, 적은 말이 메모) → 탭을 AI에게 돌려준다: 같은 작업이 그 탭에서 이어서 한다 (2026-12-03 탭 주인 하나)
//   "내가 마칠게요"(승인) → 작업을 끝낸다. 탭은 남겨 두어 마저 한다
// 30분 동안 답이 없으면 서버가 작업을 멈추고 러너가 탭을 닫는다. 비밀번호는 여기에 적지 않는다 (로그인 카드로만)

const browserCall = callFor('browser-tabs');

/** 멈춘 까닭 · 물음 · 멈춘 화면, 기다리는 동안은 그 탭의 화면 (관리자가 직접 한다) */
export function HelpTarget({ approval }: { approval: Approval }) {
  const taskId = approval.taskId;
  const shots = useLiveValue<BrowserShots | null>(
    `browser-shots:${taskId}`,
    () =>
      taskId
        ? api<BrowserShots>('GET', `/api/p/browser-tabs/shots?taskId=${taskId}`)
        : Promise.resolve({ ok: true, data: null } as const),
    [],
  );
  const stopped = shots.data?.shots.filter((s) => s.kind === 'help').at(-1) ?? null;
  const shot = useLiveValue<BrowserShot | null>(
    `browser-shot:${stopped?.id ?? 'none'}`,
    () =>
      stopped
        ? api<BrowserShot>('GET', `/api/p/browser-tabs/shots/${stopped.id}`)
        : Promise.resolve({ ok: true, data: null } as const),
    [],
  );
  const pending = approval.status === 'pending';
  const help = pending ? helpOf(approval.note) : null;
  return (
    <section className="preview" aria-label="도움이 필요해요">
      <b>도움이 필요해요</b>
      {help && <p>{help.reason}</p>}
      {help?.ask && (
        <p>
          <b>물음</b> {help.ask}
        </p>
      )}
      {stopped && <p className="label-mono">{stopped.url}</p>}
      {pending && stopped ? (
        <>
          <p className="note">
            아래 화면에서 직접 해도 돼요. 다 되면 “돌려주기”, 끝까지 직접 했으면 “내가 마칠게요”.
            비밀번호는 적지 않아요. 30분 동안 답이 없으면 멈춰요
          </p>
          <Screen call={browserCall} pin={{ url: stopped.url }} />
        </>
      ) : (
        shot.data && (
          // biome-ignore lint/performance/noImgElement: 관리자만 보는 화면 그림(base64)이라 Next의 이미지 최적화를 거치지 않는다
          <img
            src={`data:image/jpeg;base64,${shot.data.image}`}
            alt="멈춘 화면"
            style={{ display: 'block', width: '100%', height: 'auto' }}
          />
        )
      )}
    </section>
  );
}

/** 같이 하기의 결정: 돌려주기(말과 함께 같은 탭에서) · 내가 마칠게요(작업 끝) */
export function HelpDecide({
  approval,
  reload,
}: {
  approval: Approval;
  reload: () => Promise<void>;
}) {
  const action = useAction();
  const [said, setSaid] = useState('');
  const decide = (decision: 'revise' | 'approve') =>
    void action.run(
      decision,
      () =>
        api<Approval>('POST', `/api/approvals/${approval.id}/decide`, {
          version: approval.version,
          decision,
          ...(decision === 'revise' ? { note: continueNote(said, HELP_CONTINUE_NOTE) } : {}),
        }),
      {
        done: decision === 'revise' ? '이어서 해요' : '마쳤어요',
        reload,
        conflict: '이미 바뀐 승인이에요. 최신 내용을 다시 읽었어요',
      },
    );
  return (
    <div className="decide">
      <label>
        전할 말 (고른 것 · 바꾼 것)
        <textarea
          className="input"
          value={said}
          maxLength={2000}
          rows={2}
          placeholder={HELP_CONTINUE_NOTE}
          onChange={(e) => setSaid(e.target.value)}
        />
      </label>
      {action.problem && <p className="error">{action.problem}</p>}
      <div className="row">
        <button
          type="button"
          className="cta small"
          disabled={action.busy !== null}
          onClick={() => decide('revise')}
        >
          돌려주기
        </button>
        <button
          type="button"
          className="ghost"
          disabled={action.busy !== null}
          onClick={() => decide('approve')}
        >
          내가 마칠게요
        </button>
      </div>
    </div>
  );
}
