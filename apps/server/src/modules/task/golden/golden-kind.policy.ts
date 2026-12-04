import { ValueList } from '../../platform';
import { GOLDEN_TASK_KIND, type GoldenTaskKind } from '../task.tables';

// 골든 과제의 유형 (docs/운영.md 13.5 P6): 기획 · 디자인 · 개발 · 글 · 리서치 · 그 밖. 유형마다 고른 과제의 한도와 성적을 따로 본다.
// 후보의 유형은 출처 회차에서 가장 많이 맡긴 역할 에이전트로 짐작한다 (마이그레이션 golden_kind의 CASE와 같은 표). 관리자가 바꿀 수 있다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 규칙 한 곳. 골든 과제의 엔티티 · 서비스 · 읽기가 쓴다
export class GoldenKinds {
  /** 유형마다 고른 과제의 상한 (한 묶음에 돌리는 수도 같다) */
  static readonly ACTIVE_PER_KIND = 4;
  static readonly FALLBACK: GoldenTaskKind = 'other';
  private static readonly ROLES: Readonly<Record<string, GoldenTaskKind>> = {
    planner: 'plan',
    architect: 'plan',
    designer: 'design',
    developer: 'build',
    tester: 'build',
    'code-reviewer': 'build',
    writer: 'write',
    researcher: 'research',
    browser: 'research',
  };

  /** 역할 에이전트의 열쇠(agents.preset) → 유형. 모르는 역할 · 없음은 그 밖 */
  static ofPreset(preset: string | null): GoldenTaskKind {
    return (preset !== null && GoldenKinds.ROLES[preset]) || GoldenKinds.FALLBACK;
  }

  /** 받은 글자를 유형으로 (모르는 값이면 null) */
  static parse(value: string): GoldenTaskKind | null {
    return ValueList.has(GOLDEN_TASK_KIND, value) ? value : null;
  }
}
