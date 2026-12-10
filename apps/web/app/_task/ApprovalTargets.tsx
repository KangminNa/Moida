'use client';

import { api } from '../_lib/client-api';
import { useLiveValue } from '../_lib/use-live';
import { NewTabLink } from '../_ui/NewTabLink';
import { ChangeLines } from './ChangeLines';
import { share, TARGET_LABELS, tokens } from './labels';
import { PullDiff } from './PullDiff';
import { PullReviewNote } from './PullReviewNote';
import type { Agent, Approval, CodeAsk, CodePull, CodeRepoAsk } from './types';

// 승인 화면의 "무엇을 승인하는지" 칸 가운데 한도가 아닌 것. 대상은 서버에서 읽는다 (에이전트의 메모가 아니라).

/** CI 상태 (code-github의 반복 작업 ci가 GitHub의 커밋 상태 · check run에서 읽어 둔 값) */
const CI_LABELS: Record<string, string> = {
  success: '통과',
  pending: '도는 중',
  failure: '떨어짐',
  none: 'CI 없음',
};

/** code.pr.merge: 패키지가 기록한 PR (에이전트의 메모가 아니라). 승인 뒤 PR이 바뀌었으면 알린다.
 *  Moida 2 S2 승인 카드 = PR · CI · 미리 보기 (docs/운영.md 8.2). 되돌리기는 앞 배포(revert PR · 앞 버전 다시 배포) */
export function PullTarget({ approval }: { approval: Approval }) {
  const { id, version } = approval.target;
  const { data: pull, error } = useLiveValue(
    `pull:${id}`,
    () => api<CodePull>('GET', `/api/p/code-github/pulls/${id}`),
    [],
  );

  if (error) return <p className="error">{error}</p>;
  if (!pull) return <p className="label-mono">PR 불러오는 중…</p>;
  const failed = pull.checks.filter((c) => !c.ok);
  return (
    <section className="preview" aria-label="PR">
      <b>
        <NewTabLink href={pull.url}>
          {pull.repoName} #{pull.number}
        </NewTabLink>
      </b>
      {pull.title && <p>{pull.title}</p>}
      {pull.version !== version && (
        <p className="warn">
          승인 뒤 PR이 바뀌었어요 (버전 {version} → {pull.version}). 승인해도 머지로 남지 않아요
        </p>
      )}
      <dl className="kv">
        <dt>브랜치</dt>
        <dd>{pull.branch}</dd>
        <dt>커밋</dt>
        <dd>{pull.headSha.slice(0, 7)}</dd>
        <dt>검사</dt>
        <dd>
          {pull.checks.length === 0
            ? '검사 명령 없음'
            : failed.length === 0
              ? `${pull.checks.length}개 통과`
              : `실패: ${failed.map((c) => c.command).join(', ')}`}
        </dd>
        <dt>CI</dt>
        <dd>{pull.ci ? (CI_LABELS[pull.ci] ?? pull.ci) : '아직 모름'}</dd>
        <dt>미리 보기</dt>
        <dd>
          {pull.previewUrl ? (
            <NewTabLink href={pull.previewUrl}>{pull.previewUrl}</NewTabLink>
          ) : (
            '없음'
          )}
        </dd>
      </dl>
      {pull.review && <PullReviewNote review={pull.review} />}
      <PullDiff url={pull.url} />
      {pull.mergeError && <p className="warn">머지하지 못함: {pull.mergeError}</p>}
    </section>
  );
}

/** 코드 작업 열기 (2026-11-15 C): 승인하면 이 저장소 · 경로 · 지시로 코드 작업이 열린다 */
export function AskTarget({ approval }: { approval: Approval }) {
  const { id, version } = approval.target;
  const { data: ask, error } = useLiveValue(
    `code-ask:${id}`,
    () => api<CodeAsk>('GET', `/api/p/code-github/asks/${id}`),
    [],
  );

  if (error) return <p className="error">{error}</p>;
  if (!ask) return <p className="label-mono">요청 불러오는 중…</p>;
  return (
    <section className="preview" aria-label="코드 작업 요청">
      <b>
        <NewTabLink href={ask.repo.url}>{ask.repo.name}</NewTabLink> · {ask.repo.base}
      </b>
      {ask.version !== version && (
        <p className="warn">승인 뒤 요청이 바뀌었어요. 승인해도 열리지 않아요</p>
      )}
      <dl className="kv">
        <dt>고칠 곳</dt>
        <dd>{ask.paths.join(' · ')}</dd>
        <dt>지시</dt>
        <dd className="text">{ask.instruction}</dd>
      </dl>
    </section>
  );
}

/** 저장소 만들기 · 바꿔 잇기 (code.repo.*, 2026-12-07): 무엇을 만들거나 이을지 */
export function RepoAskTarget({ approval }: { approval: Approval }) {
  const { id, version } = approval.target;
  const { data: ask, error } = useLiveValue(
    `code-repo-ask:${id}`,
    () => api<CodeRepoAsk>('GET', `/api/p/code-github/repo-asks/${id}`),
    [],
  );

  if (error) return <p className="error">{error}</p>;
  if (!ask) return <p className="label-mono">요청 불러오는 중…</p>;
  return (
    <section className="preview" aria-label="저장소 요청">
      <b>
        {ask.repoUrl ? <NewTabLink href={ask.repoUrl}>{ask.name}</NewTabLink> : ask.name}
        {ask.kind === 'create' && ` · ${ask.private ? '비공개' : '공개'}`}
      </b>
      {ask.version !== version && (
        <p className="warn">승인 뒤 요청이 바뀌었어요. 승인해도 반영되지 않아요</p>
      )}
      <dl className="kv">
        <dt>할 일</dt>
        <dd>
          {ask.kind === 'create'
            ? 'GitHub에 새로 만들어 프로젝트에 잇기'
            : '프로젝트의 저장소를 이것으로 바꾸기'}
        </dd>
        {ask.description && (
          <>
            <dt>설명</dt>
            <dd className="text">{ask.description}</dd>
          </>
        )}
        {ask.error && (
          <>
            <dt>실패</dt>
            <dd className="error">{ask.error}</dd>
          </>
        )}
      </dl>
    </section>
  );
}

export function OtherTarget({ approval }: { approval: Approval }) {
  const { kind, id, version } = approval.target;
  return (
    <section className="preview" aria-label="실행 내용">
      <b>실행 내용</b>
      {/* 설정 바꾸기 (2026-11-15 C · D): 승인하면 이 칸들이 바뀐다 (승인한 뒤 대상이 바뀌면 적용하지 않고 실패) */}
      {approval.changes && <ChangeLines lines={approval.changes} setting={approval.setting} />}
      <dl className="kv">
        <dt>종류</dt>
        <dd>{TARGET_LABELS[kind] ?? kind}</dd>
        <dt>ID</dt>
        <dd>{id}</dd>
        <dt>버전</dt>
        <dd>{version}</dd>
      </dl>
    </section>
  );
}

export function LimitTarget({ approval, agent }: { approval: Approval; agent: Agent | null }) {
  if (!agent) return <OtherTarget approval={approval} />;
  const limit = agent.monthlyLimit;
  return (
    <section className="preview" aria-label="실행 내용">
      <b>실행 내용</b>
      <dl className="kv">
        <dt>이번 달 사용량</dt>
        <dd>
          {limit === null
            ? `${tokens(agent.usedThisMonth)} 토큰`
            : `${tokens(agent.usedThisMonth)} / ${tokens(limit)} 토큰 · ${share(agent.usedThisMonth, limit)}`}
        </dd>
        <dt>월 한도</dt>
        <dd>
          {limit === null ? '한도 없음' : `${tokens(limit)} 토큰 · 다음 달 1일에 사용량 초기화`}
        </dd>
      </dl>
      {approval.status === 'pending' && (
        <p>
          승인하면 월 한도가 2배{limit === null ? '' : ` (${tokens(limit * 2)} 토큰)`}로 바뀌고
          에이전트가 재개돼요
        </p>
      )}
    </section>
  );
}
