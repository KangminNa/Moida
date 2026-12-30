'use client';

import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useHubGithub } from '../../_hub/live';
import type { Hub, HubGithub, HubGithubState } from '../../_hub/types';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { WorkAddRepos } from './WorkAddRepos';
import { WorkAddGetting, WorkAddLogin, WorkAddSay } from './WorkAddSteps';
import { placeOf } from './work-add';

/** 받은 폴더 */
export type AddedFolder = { hubId: string; folder: string; projectId: string | null };

/** 그 컴퓨터의 앱에 누른 것 (서버 HubGithubPressInput) */
type Press = {
  do: 'look' | 'login' | 'cancelLogin' | 'cancel' | 'clear' | 'get' | 'url' | 'open';
  repo?: string;
  url?: string;
  folder?: string;
  as?: string;
};

// 고른 컴퓨터로 받기 (docs/허브.md 5d-8): 그 컴퓨터의 Moida 앱이 GitHub에 로그인하고 코드를 받는다.
// 여기서는 누른 것을 보내고 앱이 알린 모습을 그린다. 창을 닫아도 앱은 계속 받는다
export function WorkAddHost({
  hub,
  byUrl,
  onDone,
}: {
  hub: Pick<Hub, 'id' | 'name'>;
  /** 주소로 가져오기 탭 */
  byUrl: boolean;
  onDone: (added: AddedFolder) => void;
}) {
  const live = useHubGithub(hub.id);
  const { busy, problem, run } = useAction();
  const { run: leave } = useAction();
  const [picked, setPicked] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  /** 마지막에 받으라고 한 것: 다른 이름으로 다시 받을 때 */
  const last = useRef<Press | null>(null);
  const path = `/api/hubs/${hub.id}/repos`;
  const state = live.data?.state ?? null;
  const online = live.data?.online ?? false;
  const { reload } = live;

  const press = (body: Press) => run(body.do, () => api<HubGithub>('POST', path, body), { reload });
  const get = (body: Press) => {
    last.current = body;
    return press(body);
  };

  // 창을 열 때와 컴퓨터가 다시 연결됐을 때: 앱이 로그인과 목록을 다시 본다
  useEffect(() => {
    if (online) void run('look', () => api('POST', path, { do: 'look' }), { reload });
  }, [online, path, run, reload]);

  // 떠날 때: 로그인을 기다리던 것은 그만두고, 끝난 것은 치운다. 받는 중이면 그대로 둔다
  const now = useRef<HubGithubState | null>(null);
  now.current = state;
  useEffect(
    () => () => {
      const at = now.current;
      const tidy = (what: string) => void leave(what, () => api('POST', path, { do: what }));
      if (at?.account.state === 'waiting' || at?.account.state === 'installing')
        tidy('cancelLogin');
      if (at?.get?.step === 'done' || at?.get?.step === 'failed') tidy('clear');
    },
    [path, leave],
  );

  // 받기가 이 창에서 끝나면 바로 그 폴더의 새 작업으로. 알릴 것이 있으면 읽고 누르게 둔다
  const step = useRef<string | null | undefined>(undefined);
  const got = state?.get ?? null;
  useEffect(() => {
    const was = step.current;
    if (state) step.current = got?.step ?? null;
    if (was === undefined || was === 'done' || got?.step !== 'done' || got.note || !got.folder)
      return;
    onDone({ hubId: hub.id, folder: got.folder, projectId: got.projectId });
  }, [state, got, hub.id, onDone]);

  const foot = (left: ReactNode, right: ReactNode) => (
    <footer className="work-add-foot">
      {left}
      {right}
    </footer>
  );
  const where = (at: string) => (
    <span title={at}>
      {hub.name}의 <code>{at}</code>
    </span>
  );

  if (live.data && !online)
    return (
      <>
        <WorkAddSay title={`${hub.name}에 연결되지 않았어요`}>
          <p>Moida 앱을 켜면 이어서 보여요. 받던 저장소는 {hub.name}가 계속 받아요</p>
        </WorkAddSay>
        {foot(null, null)}
      </>
    );
  if (!state)
    return (
      <>
        <WorkAddSay title={problem ?? live.error ?? `${hub.name}에 물어보는 중…`} />
        {foot(
          <span />,
          problem && (
            <button type="button" className="ghost" onClick={() => press({ do: 'look' })}>
              다시 확인
            </button>
          ),
        )}
      </>
    );
  if (got)
    return (
      <WorkAddGetting
        get={got}
        computer={hub.name}
        busy={busy !== null}
        problem={problem}
        onCancel={() => press({ do: 'cancel' })}
        onBack={() => press({ do: 'clear' })}
        onAgain={last.current && ((as) => press({ ...(last.current as Press), as }))}
        onStart={(folder) => onDone({ hubId: hub.id, folder, projectId: got.projectId })}
      />
    );
  if (byUrl)
    return (
      <form
        className="work-add-form"
        onSubmit={(e) => {
          e.preventDefault();
          void get({ do: 'url', url: url.trim() });
        }}
      >
        <div>
          <label htmlFor="work-add-url">저장소 주소</label>
          <input
            id="work-add-url"
            className="input"
            value={url}
            maxLength={500}
            placeholder="https:// 또는 git@"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setUrl(e.target.value)}
          />
          <p>GitLab 같은 다른 곳의 저장소도 받아요. 비공개면 {hub.name}의 git 로그인을 써요</p>
          {problem && <p className="error">{problem}</p>}
        </div>
        {foot(
          where(state.home),
          <button type="submit" className="cta small" disabled={!url.trim() || busy !== null}>
            가져오기
          </button>,
        )}
      </form>
    );
  if (state.account.state !== 'in')
    return (
      <WorkAddLogin
        account={state.account}
        computer={hub.name}
        busy={busy !== null}
        problem={problem}
        onLogin={() => press({ do: 'login' })}
        onCancel={() => press({ do: 'cancelLogin' })}
      />
    );
  const repo = state.repos.find((r) => r.name === picked) ?? null;
  return (
    <>
      <WorkAddRepos
        rows={state.repos}
        loading={state.loading}
        problem={problem ?? state.error}
        more={state.more}
        computer={hub.name}
        picked={picked}
        onPick={setPicked}
        onOpen={(folder) => get({ do: 'open', folder })}
      />
      {foot(
        where(repo?.here ?? placeOf(state.home, repo?.name ?? null)),
        <button
          type="button"
          className="cta small"
          disabled={!repo || busy !== null}
          onClick={() =>
            repo &&
            get(repo.here ? { do: 'open', folder: repo.here } : { do: 'get', repo: repo.name })
          }
        >
          {repo?.here ? '열기' : '가져오기'}
        </button>,
      )}
    </>
  );
}
