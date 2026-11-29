import type { ChatCard } from './types';

// 결과 카드의 전달 전 검토 (2026-11-29, 서버 ChatGate): 기계 검사 · QA → 검토자 → 대표 확인을 회차마다 한 줄로,
// 통과하지 못했으면 "검토를 통과하지 못했어요"와 남은 문제를 단계별로 보인다 (통과로 보이지 않게).

const STAGES: Record<string, string> = { qa: 'QA', review: '검토자', accept: '대표 확인' };

const STOPPED: Record<string, string> = {
  rounds: '고치는 횟수를 다 썼어요',
  stalled: '고쳐도 나아지지 않아 멈췄어요',
  waiting: '승인을 기다리는 회차라 고치지 못했어요',
  unfinished: '일이나 검토가 끝나지 못했어요',
};

type Stage = NonNullable<ChatCard['gate']>['rounds'][number][number];

/** 단계 하나: 통과 · 고칠 것 n개 */
function stageText(stage: Stage): string {
  const name = STAGES[stage.stage] ?? stage.stage;
  if (stage.ok) return `${name} 통과`;
  return `${name} 고칠 것 ${stage.notes.length}`;
}

export function ChatCardGate({ card }: { card: ChatCard }) {
  const gate = card.gate;
  if (!gate) return null;
  const last = gate.rounds.at(-1) ?? [];
  const failed = last.filter((s) => !s.ok);
  const trail = gate.rounds
    .map((round, i) => {
      const fixed = i < gate.rounds.length - 1 ? ' → 고침' : '';
      return `검토 ${i + 1}: ${round.map(stageText).join(' · ') || '-'}${fixed}`;
    })
    .join(' · ');
  return (
    <div className="result-review">
      <p className={gate.passed ? 'note' : 'warn'}>
        {gate.passed
          ? '검토를 통과했어요'
          : `검토를 통과하지 못했어요${gate.stopped ? ` · ${STOPPED[gate.stopped] ?? gate.stopped}` : ''}`}
      </p>
      <small>{trail}</small>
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
