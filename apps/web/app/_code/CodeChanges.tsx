'use client';

import { useState } from 'react';
import { useCodeChanges, useCodeShip } from '../_hub/live';
import type { CodeChanges as Changes, CodeChange } from '../_hub/types';
import { api } from '../_lib/client-api';
import { useAction } from '../_lib/use-action';
import { Icon } from '../_ui/Icon';
import { CodeFile } from './CodeFile';
import type { CodePlace } from './CodePanel';
import { CodeReviews, REVIEWS } from './CodeReviews';
import { CodeShip } from './CodeShip';
import { CodeSide } from './CodeSide';
import { putDraft } from './code-notes';
import { useCodeDesk } from './use-desk';
import { useFresh } from './use-fresh';
import { useBranchPull } from './use-pull';

const KIND: Readonly<Record<CodeChange['kind'], string>> = {
  added: '새 파일',
  modified: '',
  deleted: '지움',
};

// 변경 화면 (O3): 왼쪽 바뀐 파일, 오른쪽 견줘 보기(바로 고칠 수 있다). 사본이면 시작한 뒤 전부를 먼저 보인다.
// 되돌리기는 커밋 안 한 것만, Moda가 쉴 때만 (서버가 409 moda_working)
export function CodeChanges({
  base,
  chat,
  onSent,
  ...place
}: CodePlace & {
  base: string | null;
  chat: { id: string; version: number } | null;
  onSent: () => void;
}) {
  const { hubId, dir, file, onFile, working, slot, listOnly = false } = place;
  const [all, setAll] = useState(base !== null);
  const since = all ? base : null;
  const changes = useCodeChanges(hubId, dir, since);
  const { desk, change } = useCodeDesk(hubId, dir);
  const undo = useAction();
  // 커밋 칸 (O3b): 보고 있는 목록과 따로 커밋 안 한 것을 읽는다
  const left = useCodeChanges(hubId, dir, null);
  const ship = useCodeShip(hubId, dir);
  const pull = useBranchPull(ship.data);
  const reload = () => Promise.all([changes.reload(), left.reload(), ship.reload()]);
  useFresh(reload, working, listOnly);

  const found = changes.data;
  // 고르지 않았으면 첫 파일을 보인다 (좁은 화면에서는 목록만)
  const first = listOnly ? null : (found?.files.find((f) => !f.secret)?.path ?? null);
  const shown = file ?? first;
  const picked = found?.files.find((f) => f.path === shown);

  function discard(files: readonly CodeChange[]) {
    const paths = files.filter((f) => !f.secret).map((f) => f.path);
    const what = paths.length === 1 ? paths[0] : `파일 ${paths.length}개`;
    const ask = `${what}의 커밋 안 한 내용을 되돌릴까요?\n지금 내용은 그 컴퓨터의 Moida 앱에 7일 동안 남아요.`;
    if (paths.length === 0 || !window.confirm(ask)) return;
    void undo
      .run(
        'undo',
        () => api<Changes>('POST', `/api/hubs/${hubId}/changes/discard`, { dir, paths }),
        {
          done: '되돌렸어요',
          reload,
        },
      )
      .then((reply) => {
        if (!reply?.ok) return;
        change((d) => paths.reduce((next, path) => putDraft(next, path, null), d));
        if (file && paths.includes(file)) onFile(null);
      });
  }

  const blocked = found?.working
    ? 'Moda가 일하는 중이에요. 끝난 뒤에 되돌릴 수 있어요'
    : undo.busy
      ? '되돌리는 중'
      : undefined;

  const list = (
    <CodeSide slot={slot}>
      <div className="code-left">
        <nav className="code-side" aria-label="바뀐 파일">
          {base && (
            <div className="code-span">
              <button type="button" aria-pressed={all} onClick={() => setAll(true)}>
                시작한 뒤 전부
              </button>
              <button type="button" aria-pressed={!all} onClick={() => setAll(false)}>
                커밋 안 한 것
              </button>
            </div>
          )}
          <div className="code-side-head">
            <span className="clamp-1">
              {found?.branch && <Icon name="branch" />}
              {found?.branch ?? ''}
            </span>
            {found && !since && found.files.length > 1 && (
              <button
                type="button"
                className="ghost small"
                disabled={blocked !== undefined}
                title={blocked}
                onClick={() => discard(found.files)}
              >
                모두 되돌리기
              </button>
            )}
          </div>
          {undo.problem && <p className="error">{undo.problem}</p>}
          {changes.error && <p className="error">{changes.error}</p>}
          {!found && !changes.error && <p className="label-mono loading">불러오는 중…</p>}
          {found?.files.length === 0 && <p className="rows-empty">바뀐 파일이 없어요</p>}
          <ul className="code-list">
            {found?.files.map((f) => (
              <li key={f.path}>
                <ChangeRow
                  file={f}
                  on={f.path === shown}
                  dirty={f.path in desk.drafts}
                  onPick={() => onFile(f.path)}
                />
              </li>
            ))}
          </ul>
          {found?.more && <p className="note">바뀐 파일이 많아 500개까지만 보여요</p>}
        </nav>
        {found && chat && (
          <CodeShip
            hubId={hubId}
            dir={dir}
            ship={ship}
            changes={left}
            found={pull}
            chat={chat}
            reload={reload}
            onReviews={() => onFile(REVIEWS)}
            onSent={onSent}
          />
        )}
      </div>
    </CodeSide>
  );

  return (
    <div
      className="code-split"
      data-open={file !== null || undefined}
      data-apart={slot !== undefined || undefined}
    >
      {list}
      {listOnly ? null : shown === REVIEWS ? (
        <CodeReviews found={pull} onFile={onFile} />
      ) : shown ? (
        <CodeFile
          key={shown}
          {...place}
          path={shown}
          compare={{ since }}
          onSaved={reload}
          extra={
            picked &&
            !since && (
              <button
                type="button"
                className="ghost small"
                disabled={blocked !== undefined}
                title={blocked}
                onClick={() => discard([picked])}
              >
                되돌리기
              </button>
            )
          }
        />
      ) : (
        <div className="code-main">
          {slot !== undefined && <p className="rows-empty">바뀐 파일을 고르면 여기에 보여요</p>}
        </div>
      )}
    </div>
  );
}

function ChangeRow({
  file,
  on,
  dirty,
  onPick,
}: {
  file: CodeChange;
  on: boolean;
  dirty: boolean;
  onPick: () => void;
}) {
  const cut = file.path.lastIndexOf('/') + 1;
  return (
    <button
      type="button"
      className="code-row"
      aria-current={on || undefined}
      disabled={file.secret}
      title={file.secret ? '키 · 인증 정보 파일은 열지 않아요' : file.path}
      onClick={onPick}
    >
      {file.secret && <Icon name="lock" />}
      <span className="code-row-name" data-kind={file.kind}>
        {file.path.slice(cut)}
        {dirty && <Unsaved />}
        <small>{file.path.slice(0, cut)}</small>
      </span>
      <span className="code-row-sum">
        {KIND[file.kind] || null}
        {file.plus !== null && file.plus > 0 && <b>+{file.plus}</b>}
        {file.minus !== null && file.minus > 0 && <i>−{file.minus}</i>}
      </span>
    </button>
  );
}

/** 저장하지 않은 글이 있다는 점 */
export function Unsaved() {
  return <span className="code-unsaved" role="img" aria-label="저장 안 함" title="저장 안 함" />;
}
