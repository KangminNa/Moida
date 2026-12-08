import type { ChatCard } from './types';

// 결과 카드의 검토 루프 (서버 ReviewLoop, Moda 2 S4a): 기계 검사 → 검토 점수 → Moda 판단을 회차마다 한 줄로,
// 통과하지 못했으면 "검토를 통과하지 못했어요"와 남은 문제를 단계별로 보인다 (통과로 보이지 않게).
// QA가 바깥 연동을 테스트용 응답으로 확인했으면 "배포 뒤 확인할 것"을 함께 보인다 (2026-11-29).

const STAGES: Record<string, string> = {
  qa: '기계 검사',
  review: '검토 점수',
  accept: 'Moda 판단',
};

const STOPPED: Record<string, string> = {
  rounds: '정한 회차를 다 돌았어요',
  stalled: '고쳐도 나아지지 않아 멈췄어요',
  waiting: '승인을 기다리는 회차라 고치지 못했어요',
  unfinished: '일이나 검토가 끝나지 못했어요',
  stopped: 'Moda가 그만하기로 했어요',
};

type Stage = NonNullable<ChatCard['gate']>['rounds'][number][number];

/** 단계 하나: 통과 · 고칠 것 n개 (점수가 있으면 평균) */
function stageText(stage: Stage): string {
  const name = STAGES[stage.stage] ?? stage.stage;
  const score = stage.score !== null ? ` ${stage.score}점` : '';
  if (stage.ok) return `${name}${score} 통과`;
  return `${name} 고칠 것 ${stage.notes.length}`;
}

export function ChatCardGate({ card }: { card: ChatCard }) {
  const gate = card.gate;
  if (!gate) return null;
  const last = gate.rounds[gate.best ?? gate.rounds.length - 1] ?? gate.rounds.at(-1) ?? [];
  const failed = last.filter((s) => !s.ok);
  // QA를 지났을 때의 메모: 테스트용 응답으로 대신해 배포 뒤 확인할 것 (떨어진 것이 아니다)
  const afterDeploy = last.find((s) => s.stage === 'qa' && s.ok)?.notes ?? [];
  const trail = gate.rounds
    .map((round, i) => `${i + 1}회차: ${round.map(stageText).join(' · ') || '-'}`)
    .join(' · ');
  // 여러 회차를 돌았으면 서버가 가장 나은 회차를 실었다 (2026-12-08)
  const best = gate.best ?? null;
  const picked =
    gate.rounds.length > 1 && best !== null
      ? `${gate.rounds.length}회차 중 ${best + 1}회차를 골랐어요`
      : null;
  return (
    <div className="result-review">
      <p className={gate.passed ? 'note' : 'warn'}>
        {gate.passed
          ? '검토를 통과했어요'
          : `검토를 통과하지 못했어요${gate.stopped ? ` · ${STOPPED[gate.stopped] ?? gate.stopped}` : ''}`}
      </p>
      {picked && <p className="note">{picked}</p>}
      <small>{trail}</small>
      {afterDeploy.length > 0 && (
        <ul className="result-checklist" aria-label="배포 뒤 확인할 것">
          {afterDeploy.map((note) => (
            <li key={note}>· 배포 뒤 확인할 것: {note}</li>
          ))}
        </ul>
      )}
      {failed.map((stage) => (
        <ul
          key={stage.stage}
          className="result-checklist"
          aria-label={`${STAGES[stage.stage] ?? stage.stage}에서 남은 문제`}
        >
          {stage.notes.map((note) => (
            <li key={note} className="unmet">
              · {STAGES[stage.stage] ?? stage.stage}: {note}
            </li>
          ))}
        </ul>
      ))}
    </div>
  );
}
