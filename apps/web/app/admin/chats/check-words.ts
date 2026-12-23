import type { CheckRun, CopyCheck } from '../../_hub/types';
import { took } from '../../_task/labels.ts';

// 후보의 테스트를 화면의 말로 (O4c 2026-12-23, docs/허브.md 5u)

const LABELS: Readonly<Record<CheckRun['state'], string>> = {
  waiting: '차례 기다림',
  preparing: '준비하는 중',
  testing: '테스트하는 중',
  passed: '통과',
  failed: '실패',
  broken: '돌리지 못함',
  stopped: '멈춤',
};

export type CheckWords = {
  state: CheckRun['state'];
  /** 결과와 덧붙이는 말 */
  line: string;
  notes: string[];
};

/** 한 번도 돌리지 않았으면 null */
export function checkWords({ last, baseline, stale }: CopyCheck): CheckWords | null {
  if (last === null) return null;
  const time = last.ms !== null && last.ms > 0 ? took(Math.max(1, Math.round(last.ms / 1000))) : '';
  const notes: string[] = [];
  if (last.state === 'failed') {
    if (baseline?.state === 'failed') notes.push('시작할 때도 실패');
    if (baseline?.state === 'passed') notes.push('시작할 때는 통과');
    if (baseline && ['waiting', 'preparing', 'testing'].includes(baseline.state))
      notes.push('시작한 상태에서도 확인하는 중');
  }
  if (last.testFiles) notes.push(`테스트 파일 ${last.testFiles}개 고침`);
  if (stale) notes.push('테스트한 뒤 코드가 바뀜');
  const done = last.state === 'passed' || last.state === 'failed';
  const why = last.state === 'broken' ? last.error : null;
  const line = [LABELS[last.state], done ? time : null, why].filter(Boolean).join(' · ');
  return { state: last.state, line, notes };
}
