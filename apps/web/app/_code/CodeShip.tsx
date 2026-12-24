'use client';

import { type ReactNode, useState } from 'react';
import type { CodeChanges, CodeShip as Ship } from '../_hub/types';
import { api } from '../_lib/client-api';
import { type Action, useAction } from '../_lib/use-action';
import type { LiveValue } from '../_lib/use-live';
import type { CodePull } from '../_task/types';
import { CodeFollow } from './CodeFollow';
import { CodeMergePlan } from './CodeMergePlan';
import { CommitForm } from './CommitForm';
import { PullForm } from './PullForm';
import { useCodeDesk } from './use-desk';
import { type BranchPull, PULLS } from './use-pull';

const MAIN = ['main', 'master'];

// 커밋 · 올리기 · PR (O3b 2026-12-22, docs/허브.md 5o): 변경 화면의 목록 아래. 지금 할 수 있는 것 하나만 앞에 보인다.
// 사람이 누를 때만 하고 Moda가 일하는 중이면 기다린다 (서버도 409 moda_working)
export function CodeShip({
  hubId,
  dir,
  ship,
  changes,
  found,
  chat,
  reload,
  onReviews,
  onSent,
}: {
  hubId: string;
  dir: string;
  ship: LiveValue<Ship>;
  /** 커밋 안 한 것 */
  changes: LiveValue<CodeChanges>;
  /** 이 브랜치의 PR */
  found: BranchPull;
  chat: { id: string; version: number };
  reload: () => unknown;
  /** 리뷰 의견을 연다 (O6b) */
  onReviews: () => void;
  /** Moda에게 말을 보낸 뒤 (대화로 돌아간다) */
  onSent: () => void;
}) {
  const { desk } = useCodeDesk(hubId, dir);
  const act = useAction();
  const now = ship.data;
  if (ship.error && !now) return <p className="code-ship error">{ship.error}</p>;
  if (!now || !changes.data) return null;

  const { branch, repo } = now;
  const files = changes.data.files.filter((f) => !f.secret);
  const { github, pull } = found;
  const onMain = branch !== null && (branch === now.base || MAIN.includes(branch));
  const waiting = changes.data.working ? 'Moda가 일하는 중이에요. 끝난 뒤에 할 수 있어요' : null;
  const canPush = branch !== null && repo !== null && !onMain && now.ahead > 0;

  const open = (title: string, body: string, follow = false) =>
    api<CodePull>('POST', PULLS, { repo: github, branch, title, body, chatId: chat.id, follow });

  function push() {
    void act
      .run('push', () => api<Ship>('POST', `/api/hubs/${hubId}/push`, { dir }), {
        done: '올렸어요',
        reload,
      })
      .then(async (reply) => {
        // 열려 있는 PR에 커밋이 더해졌다: 머지 승인이 새 커밋을 보게 서버의 줄도 맞춘다
        if (reply?.ok && pull?.status === 'open')
          await act.run('pull', () => open(pull.title || branch || '', ''));
        await found.reload();
      });
  }

  return (
    <section className="code-ship" aria-label="커밋과 PR">
      {files.length > 0 && branch && (
        <CommitForm
          key={`commit:${now.head}`}
          files={files}
          unsaved={files.filter((f) => f.path in desk.drafts).length}
          blocked={waiting !== null}
          act={act}
          onCommit={(message, paths) =>
            act.run(
              'commit',
              () => api<Ship>('POST', `/api/hubs/${hubId}/commit`, { dir, message, paths }),
              { done: '커밋했어요', reload },
            )
          }
        />
      )}
      {branch === null && <p className="note">브랜치 위에 있지 않아 커밋할 수 없어요</p>}
      {onMain && now.ahead > 0 && repo && (
        <p className="note">기본 브랜치에는 올리지 않아요. 새 세션에서 사본을 골라 주세요</p>
      )}
      {!repo && now.ahead > 0 && branch && <p className="note">올릴 원격 저장소가 없어요</p>}
      {canPush && (
        <button
          type="button"
          className={files.length > 0 ? 'ghost small' : 'cta small'}
          disabled={waiting !== null || act.busy !== null}
          onClick={push}
        >
          {act.busy === 'push' ? '올리는 중' : `커밋 ${now.ahead}개 올리기`}
        </button>
      )}
      {pull ? (
        <OpenPull pull={pull} chat={chat} act={act} onSent={onSent}>
          {pull.status === 'open' && (
            <CodeFollow
              pull={pull}
              chatId={chat.id}
              items={found.reviews.data?.items ?? []}
              act={act}
              reload={found.reload}
              onReviews={onReviews}
            />
          )}
          <CodeMergePlan pull={pull} chatId={chat.id} act={act} reload={found.reload} />
        </OpenPull>
      ) : (
        now.pushed &&
        now.ahead === 0 &&
        !onMain &&
        github &&
        found.pulls && (
          <PullForm
            key={`pull:${now.head}`}
            title={now.subject ?? ''}
            busy={act.busy}
            onOpen={(title, body, follow) =>
              void act.run('pull', () => open(title, body, follow), {
                done: (made) => `PR #${made.number}을 만들었어요`,
                reload: found.reload,
              })
            }
          />
        )
      )}
      {waiting && (files.length > 0 || canPush) && <p className="note">{waiting}</p>}
      {act.problem && <p className="error">{act.problem}</p>}
    </section>
  );
}

function OpenPull({
  pull,
  chat,
  act,
  onSent,
  children,
}: {
  pull: CodePull;
  chat: { id: string; version: number };
  act: Action;
  onSent: () => void;
  children: ReactNode;
}) {
  const [requestId] = useState(() => crypto.randomUUID());
  const message = `PR ${pull.url} 을 확인하고 문제가 없으면 머지 승인을 올려 줘.`;
  return (
    <div className="code-ship-pull">
      <a href={pull.url} target="_blank" rel="noopener noreferrer">
        PR #{pull.number} {pull.title}
      </a>
      {children}
      {pull.status === 'open' && !pull.mergePlan?.waiting && (
        <button
          type="button"
          className="ghost small"
          disabled={act.busy !== null}
          title="Moda가 PR을 보고 승인 화면에 머지를 올려요"
          onClick={() =>
            void act
              .run(
                'ask',
                () =>
                  api('POST', `/api/chats/${chat.id}/messages`, {
                    requestId,
                    version: chat.version,
                    message,
                  }),
                { done: 'Moda에게 맡겼어요', conflict: '그사이 바뀐 대화예요. 다시 눌러 주세요' },
              )
              .then((reply) => reply?.ok && onSent())
          }
        >
          Moda에게 확인 맡기기
        </button>
      )}
    </div>
  );
}
