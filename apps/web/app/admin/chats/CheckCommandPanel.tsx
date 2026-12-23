'use client';

import { useState } from 'react';
import { useCheckCommand } from '../../_hub/live';
import type { CheckCommand } from '../../_hub/types';
import { api } from '../../_lib/client-api';
import { type Action, useAction } from '../../_lib/use-action';
import { useProject } from '../../_task/live';
import './rivals.css';

/** 테스트를 돌릴 폴더 (원본). projectId가 있으면 아직 정하지 않은 명령을 프로젝트의 것으로 채워 보인다 */
export type CheckPlace = { hubId: string; dir: string; projectId: string | null };

// 후보마다 돌릴 준비 · 테스트 명령 (O4c 2026-12-23, docs/허브.md 5u). 폴더마다 하나를 기억하고 사람만 정한다
export function CheckCommandPanel({ place }: { place: CheckPlace }) {
  const seen = useCheckCommand(place.hubId, place.dir);
  const action = useAction();
  const [open, setOpen] = useState(false);
  const d = seen.data;
  if (seen.error) return <p className="error">{seen.error}</p>;
  if (!d) return <p className="label-mono loading">불러오는 중…</p>;
  if (!open)
    return (
      <div className="check-now">
        <span>
          테스트 {d.test ? <code>{d.test}</code> : <small>후보가 끝나면 돌릴 명령이 없어요</small>}
        </span>
        <button type="button" className="ghost small" onClick={() => setOpen(true)}>
          {d.test ? '고치기' : '명령 정하기'}
        </button>
      </div>
    );

  async function save(prepare: string, test: string) {
    const reply = await action.run(
      'save',
      () =>
        api('PUT', `/api/hubs/${place.hubId}/check-command`, {
          dir: place.dir,
          prepare,
          test,
          version: d?.version ?? 0,
        }),
      {
        done: test ? '테스트 명령을 저장했어요' : '테스트 명령을 비웠어요',
        reload: seen.reload,
        conflict: '그사이 바뀌었어요. 지금 명령을 다시 읽었어요',
      },
    );
    if (reply?.ok) setOpen(false);
  }

  const form = { now: d, action, onSave: save, onClose: () => setOpen(false) };
  return place.projectId && d.version === 0 ? (
    <FromProject id={place.projectId} {...form} />
  ) : (
    <CheckCommandForm key={d.version} prepare={d.prepare} test={d.test} {...form} />
  );
}

type FormProps = {
  now: CheckCommand;
  action: Action;
  onSave: (prepare: string, test: string) => void;
  onClose: () => void;
};

/** 아직 정하지 않았으면 프로젝트의 명령으로 채워 둔다. 저장해야 쓴다 */
function FromProject({ id, ...form }: FormProps & { id: string }) {
  const { data, error } = useProject(id);
  if (!data && !error) return <p className="label-mono loading">불러오는 중…</p>;
  const { setup = '', test = '' } = data?.commands ?? {};
  return <CheckCommandForm prepare={setup} test={test} {...form} />;
}

function CheckCommandForm({
  prepare: first,
  test: main,
  now,
  action,
  onSave,
  onClose,
}: FormProps & { prepare: string; test: string }) {
  const [prepare, setPrepare] = useState(first);
  const [test, setTest] = useState(main);
  const busy = action.busy !== null;
  return (
    <div className="check-form">
      <div className="check-fields">
        <label className="field">
          <span>준비</span>
          <input
            className="input"
            value={prepare}
            maxLength={300}
            placeholder="pnpm install"
            onChange={(e) => setPrepare(e.target.value)}
          />
        </label>
        <label className="field">
          <span>테스트</span>
          <input
            className="input"
            value={test}
            maxLength={300}
            placeholder="pnpm test"
            onChange={(e) => setTest(e.target.value)}
          />
        </label>
      </div>
      <p className="note">
        후보가 모두 끝나면 후보마다 똑같이 돌려요. 하나에 10분까지 기다리고, 이 폴더에 저장해 둬요
      </p>
      {!now.granted && (
        <p className="note">
          이 폴더에 파일 쓰기와 셸 쓰기 권한이 있어야 해요.{' '}
          <a href="/admin/hubs">컴퓨터에서 권한 주기</a>
        </p>
      )}
      {action.problem && <p className="error">{action.problem}</p>}
      <div className="row">
        <button
          type="button"
          className="cta small fit"
          disabled={busy || (prepare === now.prepare && test === now.test)}
          onClick={() => onSave(prepare, test)}
        >
          명령 저장
        </button>
        <button type="button" className="ghost small" onClick={onClose}>
          닫기
        </button>
      </div>
    </div>
  );
}
