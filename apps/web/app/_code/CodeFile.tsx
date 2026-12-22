'use client';

import dynamic from 'next/dynamic';
import type { ReactNode } from 'react';
import { useCodeFile } from '../_hub/live';
import type { CodeFile as Saved } from '../_hub/types';
import { api } from '../_lib/client-api';
import { useAction } from '../_lib/use-action';
import { Icon } from '../_ui/Icon';
import { SaveButton } from '../_ui/SaveButton';
import type { CodePlace } from './CodePanel';
import { afterSave, plainBreaks, putDraft, putNote } from './code-notes';
import { useCodeDesk } from './use-desk';
import { useFresh } from './use-fresh';

/** 편집기: 파일을 열 때만 싣는다 (CodeMirror 묶음이 크다) */
const CodeEditor = dynamic(() => import('./CodeEditor').then((m) => m.CodeEditor), {
  ssr: false,
  loading: () => <p className="label-mono loading">불러오는 중…</p>,
});

/** 내용을 보이지 못하는 까닭 (서버 CodeSide.why) */
const WHY: Readonly<Record<string, string>> = {
  missing: '지운 파일이에요',
  secret_file: '키 · 인증 정보 파일은 열지 않아요',
  too_large: '256KB보다 큰 파일이라 여기서 열지 않아요',
  not_text: '그림이나 실행 파일처럼 글이 아닌 파일이에요',
  not_file: '파일이 아니거나 작업 폴더 밖을 가리켜요',
  not_found: '없는 파일이에요',
};

// 파일 하나 (O3): 보고 고치고 저장한다. compare면 바뀌기 전과 견줘 보인다.
// 고치는 사이 파일이 바뀌면(대개 Moda) 덮지 않고 둘을 견줘 보이고 사람이 고른다
export function CodeFile({
  hubId,
  dir,
  path,
  compare = null,
  working,
  onFile,
  onSaved,
  extra,
}: Omit<CodePlace, 'file'> & {
  path: string;
  compare?: { since: string | null } | null;
  onSaved?: () => unknown;
  /** 머리 줄의 단추 (되돌리기) */
  extra?: ReactNode;
}) {
  const file = useCodeFile(hubId, dir, path, compare);
  const { desk, change } = useCodeDesk(hubId, dir);
  const saving = useAction();
  useFresh(file.reload, working);

  const draft = desk.drafts[path] ?? null;
  const after = file.data?.after ?? null;
  const disk = after?.text != null ? plainBreaks(after.text) : null;
  const was = file.data?.before?.text;
  // 고치기 시작한 뒤 파일이 바뀌었다
  const clash = draft !== null && disk !== null && draft.sha !== after?.sha;

  function save() {
    if (!draft || !after?.sha) return;
    const { text } = draft;
    void saving
      .run('save', () =>
        api<Saved>('PUT', `/api/hubs/${hubId}/file`, { dir, path, sha: draft.sha, text }),
      )
      .then(async (reply) => {
        if (reply?.ok && reply.data.sha) {
          const { sha } = reply.data;
          await file.reload();
          change((d) => afterSave(d, path, text, sha));
          void onSaved?.();
        } else if (reply?.ok === false && reply.error.reason === 'file_changed') {
          await file.reload(); // 견줘 보기가 까닭을 말한다
          saving.clear();
        }
      });
  }

  const edit = (text: string) => {
    if (!after?.sha) return;
    const sha = draft?.sha ?? after.sha;
    change((d) => putDraft(d, path, text === disk && !clash ? null : { sha, text }));
  };
  /** 내 글을 바뀐 파일 위에 얹는다: 저장하면 견줘 본 그대로가 된다 */
  const keepMine = () =>
    after?.sha && draft && change((d) => putDraft(d, path, { ...draft, sha: after.sha ?? '' }));
  const drop = () => change((d) => putDraft(d, path, null));

  const text = draft?.text ?? disk;
  const before = clash ? disk : was != null ? plainBreaks(was) : compare ? '' : null;

  return (
    <section className="code-main" aria-label={path}>
      <header className="code-head">
        <button
          type="button"
          className="icon-button code-back"
          aria-label="목록으로"
          onClick={() => onFile(null)}
        >
          <Icon name="back" />
        </button>
        <span className="code-path" title={path}>
          <bdi>{path}</bdi>
        </span>
        {extra}
        {draft && !clash && (
          <button type="button" className="ghost small" onClick={drop}>
            고친 것 버리기
          </button>
        )}
        {(draft || saving.done) && !clash && disk !== null && (
          <SaveButton
            className="cta small fit"
            busy={saving.busy !== null}
            saved={saving.done === 'save' && !draft}
            onClick={save}
          />
        )}
      </header>
      {saving.problem && <p className="error">{saving.problem}</p>}
      {file.error && <p className="error">{file.error}</p>}
      {clash && (
        <div className="code-clash" role="alert">
          <p>고치는 사이 파일이 바뀌었어요. 지금 파일과 내 글을 견줘 보여요</p>
          <span className="row">
            <button type="button" className="cta small fit" onClick={keepMine}>
              내 글로 이어서 고치기
            </button>
            <button type="button" className="ghost small" onClick={drop}>
              바뀐 파일 쓰기
            </button>
          </span>
        </div>
      )}
      {!after ? (
        !file.error && <p className="label-mono loading">불러오는 중…</p>
      ) : (
        <>
          {after.why && (
            <p className="code-why">
              {WHY[after.why] ?? '열 수 없는 파일이에요'}
              {draft && ' 고치던 글은 아래에 남아 있어요'}
            </p>
          )}
          {(text !== null || was != null) && (
            <CodeEditor
              path={path}
              text={text ?? ''}
              before={before}
              editable={disk !== null && !clash}
              notes={desk.notes.filter((n) => n.path === path)}
              onChange={edit}
              onSave={save}
              onNote={(note) => change((d) => putNote(d, note))}
            />
          )}
        </>
      )}
    </section>
  );
}
