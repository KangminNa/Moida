import type { SkillDetail } from '../../_task/types';

type Score = SkillDetail['scores'][number];
type RoleScore = SkillDetail['roleScores'][number];
type Version = Pick<Score, 'source' | 'revision' | 'hash'>;

const percent = (part: number, whole: number) =>
  whole > 0 ? `${Math.round((part / whole) * 100)}%` : '-';

const keyOf = (s: Version) => `${s.source}:${s.revision}:${s.hash}`;

const versionOf = (s: Version) =>
  s.source === 'console' ? `콘솔 버전 ${s.revision}` : `저장소 버전 ${(s.hash ?? '').slice(0, 7)}`;

/** 버전의 모든 일 칸 */
function allCell(s: Score, min: number): string {
  const finished = s.done + s.failed;
  if (!s.settled) return `판단 보류 · 끝난 일 ${finished}개 (${min}개부터)`;
  const tokens =
    s.tokensPerDone === null ? '' : ` · ${s.tokensPerDone.toLocaleString('ko-KR')} 토큰`;
  return `한 번에 통과 ${percent(s.firstPass, finished)} · 일 ${s.tasks}개 · 고쳐 달라 평균 ${s.avgFixes ?? 0}번${tokens}`;
}

/** 역할 하나의 칸 */
function roleCell(s: RoleScore | undefined, min: number): string {
  if (!s) return '-';
  return s.score === null ? `보류 (${s.done + s.failed}/${min})` : `${s.score}% · 일 ${s.tasks}개`;
}

// 스킬 성적 한 표 (2026-11-28 보관함 정리: 버전별 성적 · 역할별 점수 · 역할 성장 셋을 합침).
// 버전마다 모든 일 한 줄과 역할마다 한 줄. 기준은 같다: 최근 기간에 그 버전으로 처음 실행한 일, 관리자의 수정 요청 · 반려 없이 끝낸 비율.
// 끝난 일이 적으면 비율을 보이지 않고 "판단 보류"(몇 개로 버전을 고르지 않게). role을 주면 그 역할 칸만 (?role=, 에이전트 카드의 "스킬 · 성장")
export function SkillScores({
  scores,
  roleScores,
  days,
  min,
  role,
}: {
  scores: readonly Score[];
  roleScores: readonly RoleScore[];
  days: number;
  min: number;
  role: string | null;
}) {
  const roles = [
    ...new Map(
      roleScores
        .filter((s) => role === null || s.role === role)
        .map((s) => [s.role, s.roleName ?? '역할 없는 에이전트'] as const),
    ),
  ];
  const cellOf = (v: Version, r: string | null) =>
    roleScores.find((s) => s.role === r && keyOf(s) === keyOf(v));
  return (
    <>
      <h2 className="label-mono">성적 · 최근 {days}일</h2>
      {scores.length === 0 ? (
        <p className="note">아직 이 스킬로 한 일 없음</p>
      ) : (
        <ol className="list">
          {scores.map((s) => (
            <li key={keyOf(s)} className="list-cell stack">
              <b>{versionOf(s)}</b>
              <span>모든 일 · {allCell(s, min)}</span>
              {roles.map(([key, name]) => (
                <span key={key ?? ''} className="label-mono">
                  {name} · {roleCell(cellOf(s, key), min)}
                </span>
              ))}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
