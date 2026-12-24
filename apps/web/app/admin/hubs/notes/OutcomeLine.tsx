import Link from 'next/link';
import { DID_WHY } from '../../../_hub/did-why';
import type { AppOutcome } from '../../../_hub/types';
import { ago } from '../../../_lib/time-ago';
import { outcomeRoutine, outcomeText, outcomeWhy } from './note-words';

/** 앱 · 사이트 하나에서 화면 일을 얼마나 해냈는가 (D1c-1): 성공 · 까닭마다의 수 · 못 끝낸 최근 일 */
export function OutcomeLine({ outcome }: { outcome: AppOutcome }) {
  const routine = outcomeRoutine(outcome);
  return (
    <div className="note-outcome">
      <p>{outcomeText(outcome)}</p>
      {routine && <p>{routine}</p>}
      {outcome.fails.length > 0 && (
        <details>
          <summary>{outcomeWhy(outcome)}</summary>
          <ul aria-label="못 끝낸 최근 일">
            {outcome.fails.map((f) => (
              <li key={f.id}>
                {f.taskId ? <Link href={`/admin/tasks/${f.taskId}`}>{f.goal}</Link> : f.goal}
                <small className="note">
                  {DID_WHY[f.why]} · {ago(f.at)}
                </small>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
