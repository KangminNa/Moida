import type { JudgedKey } from '../../../_search/types';

type Grade = 0 | 1 | 2;
const GRADES: readonly { value: Grade; name: string }[] = [
  { value: 2, name: '꼭 맞음' },
  { value: 1, name: '조금' },
  { value: 0, name: '안 맞음' },
];
const NAME: Record<number, string> = { 2: '꼭 맞음', 1: '조금', 0: '안 맞음' };

// 질문 하나의 위 카드와 판정 단추. 내 판정이 있으면 그 단추가 칠해지고, AI 판정은 옆에 적는다
export function JudgedCards({
  judged,
  busy,
  onGrade,
}: {
  judged: JudgedKey;
  busy: boolean;
  onGrade: (cardId: string, grade: Grade) => void;
}) {
  if (judged.cards.length === 0) return <p className="rows-empty">이 질문의 카드 없음</p>;
  return (
    <ul className="list" aria-label={`${judged.q}의 카드`}>
      {judged.cards.map((c) => (
        <li key={c.id} className="item">
          <div className="item-main">
            <b>
              {c.title} <small>· {c.category}</small>
            </b>
            <small>
              {c.line ?? ''}
              {c.ai !== null && ` · AI ${NAME[c.ai]}`}
            </small>
          </div>
          <div className="row">
            {GRADES.map((g) => (
              <button
                key={g.value}
                type="button"
                className={c.owner === g.value ? 'primary' : 'ghost'}
                aria-pressed={c.owner === g.value}
                disabled={busy}
                onClick={() => onGrade(c.id, g.value)}
              >
                {g.name}
              </button>
            ))}
          </div>
        </li>
      ))}
    </ul>
  );
}
