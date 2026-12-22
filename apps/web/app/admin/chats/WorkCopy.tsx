'use client';

import { useHubCopy, useHubs } from '../../_hub/live';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import type { Chat } from '../../_task/types';
import { Icon } from '../../_ui/Icon';
import { removeCopy, retryCopy } from '../hubs/copy-actions';
import { folderName } from './work-rail';

type CopyChat = Pick<Chat, 'id' | 'version' | 'targetHubId' | 'workDir' | 'copy'>;

/** 이 세션의 사본: 읽기와 할 수 있는 일. when이 바뀌면 파일 수를 다시 센다 */
function useCopy(chat: CopyChat, id: string, hubId: string, when: string) {
  const online = useHubs().data?.hubs.find((h) => h.id === hubId)?.online ?? false;
  const seen = useHubCopy(id, hubId, `${when}:${online}`);
  const action = useAction();
  const copy = seen.data;
  return {
    online,
    copy,
    error: seen.error,
    action,
    retry: () => copy && void retryCopy(copy, action, seen.reload),
    remove: () => copy && void removeCopy(copy, action, seen.reload),
    /** 사본을 그만두고 원본 폴더에서 이어 한다 (사본 폴더는 남는다) */
    source: () =>
      void action.run(
        'source',
        () =>
          api('PATCH', `/api/chats/${chat.id}`, { version: chat.version, workDir: chat.workDir }),
        {
          done: '원본에서 해요',
          reload: seen.reload,
          conflict: '그사이 바뀐 대화예요. 다시 눌러 주세요',
        },
      ),
  };
}

/** 오른쪽 칸 (O2): 브랜치 · 시작한 곳 · 바뀐 파일 · 새 커밋 · 지우기 */
export function WorkCopy({ chat, when }: { chat: CopyChat; when: string }) {
  if (!chat.copy || !chat.targetHubId) return null;
  return <CopyBox chat={chat} id={chat.copy.id} hubId={chat.targetHubId} when={when} />;
}

type BoxProps = { chat: CopyChat; id: string; hubId: string; when: string };

function CopyBox({ chat, id, hubId, when }: BoxProps) {
  const { copy, online, error, action, remove } = useCopy(chat, id, hubId, when);
  return (
    <section className="work-info">
      <h3>사본</h3>
      {!copy ? (
        error ? (
          <p className="error">{error}</p>
        ) : (
          <p className="label-mono loading">불러오는 중…</p>
        )
      ) : (
        <>
          <p className="work-copy-branch" title={copy.path ?? undefined}>
            <Icon name="branch" />
            <b>{copy.branch}</b>
          </p>
          <dl className="work-copy">
            <dt>원본</dt>
            <dd title={copy.source}>{folderName(copy.source)}</dd>
            {copy.base && (
              <>
                <dt>시작</dt>
                <dd>
                  {copy.from ? `${copy.from} · ` : ''}
                  {copy.base.slice(0, 7)}
                </dd>
              </>
            )}
            {copy.changed !== null && (
              <>
                <dt>바뀐 파일</dt>
                <dd>{copy.changed}개</dd>
                <dt>새 커밋</dt>
                <dd>{copy.ahead}개</dd>
              </>
            )}
          </dl>
          {copy.state === 'ready' && copy.changed === null && (
            <p className="note">컴퓨터가 켜지면 바뀐 파일을 세요</p>
          )}
          {copy.state === 'removing' && <p className="note">지우는 중…</p>}
          {copy.state === 'ready' && (
            <button
              type="button"
              className="ghost small fit"
              disabled={!online || action.busy !== null}
              title={online ? undefined : '컴퓨터가 켜지면 지울 수 있어요'}
              onClick={remove}
            >
              {action.busy ? '지우는 중' : '사본 지우기'}
            </button>
          )}
          {action.problem && <p className="error">{action.problem}</p>}
        </>
      )}
    </section>
  );
}

/** 대화 안의 알림 (O2): 사본이 없어 일이 기다리는 동안. 만들지 못했으면 까닭과 다음에 할 일 */
export function WorkCopyWait({ chat }: { chat: CopyChat }) {
  if (!chat.copy || chat.copy.ready || !chat.targetHubId) return null;
  return <CopyWaitBox chat={chat} id={chat.copy.id} hubId={chat.targetHubId} when="" />;
}

function CopyWaitBox({ chat, id, hubId, when }: BoxProps) {
  const { copy, online, action, retry, source } = useCopy(chat, id, hubId, when);
  const stuck = copy?.state === 'failed' || copy?.state === 'removed';
  return (
    <div className="work-copy-wait" data-stuck={stuck || undefined} role="status">
      <p>
        {copy?.state === 'failed'
          ? `사본을 만들지 못했어요. ${copy.error ?? ''}`
          : copy?.state === 'removed'
            ? '지운 사본이에요. 이어서 일할 곳을 골라 주세요'
            : online
              ? '사본을 만드는 중이에요. 다 되면 바로 시작해요'
              : '컴퓨터가 켜지면 사본을 만들고 시작해요'}
      </p>
      <span className="row">
        {stuck && (
          <button
            type="button"
            className="cta small fit"
            disabled={action.busy !== null}
            onClick={retry}
          >
            다시 만들기
          </button>
        )}
        {(stuck || !online) && (
          <button
            type="button"
            className="ghost small"
            disabled={action.busy !== null}
            onClick={source}
          >
            원본에서 하기
          </button>
        )}
      </span>
      {action.problem && <p className="error">{action.problem}</p>}
    </div>
  );
}
