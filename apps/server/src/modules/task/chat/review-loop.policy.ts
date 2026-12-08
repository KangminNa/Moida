import { Task } from '../task/task';
import type { ChatReviewVerdict, ReviewStage, ReviewTrail } from './chat.view';
import type { ChatTurnRow } from './chat-history.policy';
import { ChatResult } from './chat-result.policy';
import { ChatReview } from './chat-review.policy';
import { TurnDeliver } from './turn-deliver.policy';

/** 가라앉은 회차의 세 단계 재료 (ChatResultService가 모아 ReviewLoop.judge에 넘긴다) */
export type ReviewLoopInput = {
  /** 지금 회차 맨 위 작업의 상태 */
  root: string | null;
  /** 1단계: 받을 것이 결과에 없음 (ChatResult.missing) */
  missing?: readonly string[];
  /** 1단계: 이번 회차의 하네스 검사 가운데 떨어진 것 (ReviewLoop.qaOf) */
  qa: readonly string[];
  /** 1단계를 지났을 때 남기는 것: 앱 QA가 테스트용 응답으로 대신해 배포 뒤 확인할 것 (ReviewLoop.afterDeployOf) */
  afterDeploy?: readonly string[];
  /** 2단계: 검토자가 있는가, 검토 작업의 상태와 판정 (끝나지 않았으면 null) */
  reviewer: boolean;
  reviewStatus: string | null;
  review: ChatReviewVerdict | null;
  /** 3단계: 대표 확인 작업의 상태와 판정 (ModaCheck.acceptOf) */
  acceptStatus: string | null;
  accept: ChatReviewVerdict | null;
  /** 앞서 떨어져 고친 회차들의 기록 (ReviewLoop.roundsIn)과 모두 도는 회차 수 (대표의 review_rounds, 2026-12-08부터 처음 회차 포함) */
  before: readonly ReviewStage[][];
  roundsMax: number;
  /** 앞서 방법을 바꿔 다시 맡긴 적이 있는가 (ReviewLoop.replannedIn): 정체면 한 번은 방법을 바꾼다 */
  replanned?: boolean;
};

/** 판단의 답: 다음 할 일 · 이번 회차의 단계들 · 멈춘 까닭 · 다시 맡길 때 방법을 바꾸는가 */
export type ReviewLoopStep = {
  step: string;
  stages: ReviewStage[];
  stopped: string | null;
  replan: boolean;
};

// 검토 루프 하나 (Moda 2 S4a, 2026-12-02 C안. 그 전 이름은 전달 전 검토 2026-11-29). 상태 없음.
// 카드에 실을 것(바깥 승인 · 결과물)이 있거나 받을 것이 빠진 회차는 세 단계를 차례로 모두 통과해야 카드에 "통과"로 실린다:
//   1 기계 검사: 받을 것 · 모듈이 짚은 빠진 점 · 러너의 result.checks (떨어짐 · 찍지 못함 · 미검증은 통과가 아님)
//   2 검토 점수: 검토자(다른 엔진의 검토자 짝, 없으면 검토 에이전트)가 완료 조건마다 1~5점, 실을 글 · 앱 화면도 함께 본다
//   3 Moda 판단: 대표가 완료 조건마다 확인하고 통과 · 고쳐서 다시 · 방법 바꾸기(replan) · 그만(stop)을 정한다
// 떨어진 단계가 있으면 그 문제를 실어 대표에게 다시 맡기고(result-fix), 고친 회차는 1단계부터 다시 본다. 회차는
// 대표의 review_rounds(기본 3, 1~5)로 센다: 처음 회차를 포함해 모두 그만큼 (2026-12-08 "3번 반복해 나은 것만"). 다 통과하면 일찍 끝.
// 고쳐도 나아지지 않으면(정체) 한 번은 방법을 바꿔 다시 맡기고, 또 정체면 멈춘다. 다 쓰거나 멈추면 회차들 가운데
// 가장 나은 회차(ReviewLoop.best: 통과한 단계 수 → 점수 → 나중 회차)를 "통과하지 못함"과 함께 카드에 싣는다
// (실을 것이 없으면 대화에 한 줄, ChatResultService). 다음 회차는 지금까지 가장 나은 회차에서 이어서 고친다 (result-fix의 best).
// 짧은 답만 낸 회차는 루프를 돌지 않는다 (바깥으로 나가는 것이 아니다). 승인(원칙 7)은 그대로다: 루프는 카드가 준비됐는지만 정한다
// (검수 승인은 2026-12-05 S9에 앱과 함께 없앴다)
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. 결과 결재의 서비스 · 읽기가 함께 쓴다
export class ReviewLoop {
  static readonly QA = 'qa';
  static readonly REVIEW = 'review';
  static readonly ACCEPT = 'accept';
  /** 고친 회차의 까닭 (payload.chat.fixBy): 검토자는 예전 검토 반영과 같은 값이다 */
  private static readonly BY: readonly string[] = [
    ReviewLoop.QA,
    ChatResult.BY_REVIEW,
    ReviewLoop.ACCEPT,
  ];
  static readonly ROUNDS_DEFAULT = 3;
  static readonly ROUNDS_MAX = 5;
  /** 통과로 보지 않는 검사 (ok여도): 찍지 못함 · 미검증 · 확인하지 못함 */
  private static readonly UNSURE = /찍지 못|미검증|검증하지 못|확인하지 못|확인 못|확인할 수 없/;
  private static readonly NOTE_MAX = 300;
  private static readonly NOTES_MAX = 10;

  /** 대표 확인의 다음 (result-accept의 next) */
  static readonly REPLAN = 'replan';
  static readonly STOP = 'stop';

  /** 대화에 한 줄로 알리는 멈춤 (일이 끝나지 못한 것은 작업 실패 알림이 따로 간다) */
  private static readonly SAY_STOPPED: readonly string[] = ['rounds', 'stalled', 'stopped'];

  /** 1단계의 받을 것 문제: 있어야 하는 것 (빠지지 않았으면 없음) */
  static missingNotes(missing: string | null): string[] {
    if (missing === null) return [];
    return [`받을 것(${TurnDeliver.label(missing)})이 결과에 없음: ${ChatResult.needOf(missing)}`];
  }

  /** 실을 것 없이 멈춘 루프의 한 줄 (대화에). 한도 · 정체 · 그만이 아니면 null */
  static stoppedLine(judged: ReviewLoopStep): string | null {
    if (!ReviewLoop.SAY_STOPPED.includes(judged.stopped ?? '')) return null;
    const last = judged.stages.at(-1);
    const why = last && !last.ok ? last.notes.slice(0, 3).join(' · ') : '';
    return `검토 루프를 통과하지 못했어요${why ? `: ${why}` : ''}`;
  }

  /** 루프를 도는 회차인가: 카드에 실을 것이 있거나 받을 것이 빠졌다 (짧은 답만 낸 회차는 돌지 않는다) */
  static gated(items: number, missing: boolean): boolean {
    return items > 0 || missing;
  }

  /** 1단계: 이번 회차의 하네스 검사 가운데 통과가 아닌 것 ("이름: 어떻게") */
  static qaOf(results: readonly unknown[]): string[] {
    const failed: string[] = [];
    for (const result of results) {
      const checks = (result as { checks?: unknown } | null)?.checks;
      for (const raw of Array.isArray(checks) ? checks : []) {
        const c = (raw ?? {}) as { name?: unknown; ok?: unknown; how?: unknown };
        const how = typeof c.how === 'string' ? c.how : '';
        if (c.ok === true && !ReviewLoop.UNSURE.test(how)) continue;
        failed.push(ReviewLoop.cut(`${String(c.name ?? '검사')}: ${how || '떨어짐'}`));
      }
    }
    return [...new Set(failed)].slice(0, ReviewLoop.NOTES_MAX);
  }

  /**
   * 이번 회차의 앱 QA가 테스트용 응답 · 값으로 대신한 것 (result.qa.afterDeploy, 2026-11-29): 실제 응답 · 키 · 발송은
   * 배포 뒤에야 안다. 떨어진 것이 아니라 대표가 답에 "배포 뒤 확인할 것"으로 적고 카드의 QA 단계에 보인다
   */
  static afterDeployOf(results: readonly unknown[]): string[] {
    const out: string[] = [];
    for (const result of results) {
      const list = (result as { qa?: { afterDeploy?: unknown } } | null)?.qa?.afterDeploy;
      for (const item of Array.isArray(list) ? list : [])
        if (typeof item === 'string' && item.trim()) out.push(ReviewLoop.cut(item));
    }
    return [...new Set(out)].slice(0, ReviewLoop.NOTES_MAX);
  }

  /**
   * 다음에 할 일과 이번 검토 회차의 기록. 단계는 차례로: 1이 떨어지면 2 · 3을 보지 않고 고친다.
   * 고칠 수 있는 때: 한도가 남았다. 승인만 기다리는 회차도 검토 · Moda 판단의 피드백은 고친다 (2026-12-07 "피드백은 수행하고 결과만 승인"):
   * 서버가 그 회차의 기다리는 승인을 거두고 고친 회차를 연다 (ChatResultService). 사람은 고친 결과만 승인한다.
   * 정체(같은 단계, 점수가 오르지 않음)면 한 번은 방법을 바꿔(replan) 다시 맡기고, 이미 바꿨으면 멈춘다.
   * 대표 확인이 그만(stop)이라고 하면 바로 멈추고, 방법 바꾸기(replan)라고 하면 방법을 바꿔 다시 맡긴다
   */
  static judge(s: ReviewLoopInput): ReviewLoopStep {
    const stages: ReviewStage[] = [];
    const card = (stopped: string | null): ReviewLoopStep => ({
      step: ChatResult.CARD,
      stages,
      stopped,
      replan: false,
    });
    if (s.root !== Task.DONE && s.root !== Task.WAITING) return card('unfinished');
    const fail = (stage: ReviewStage, fix: string, asked: string | null = null): ReviewLoopStep => {
      stages.push(stage);
      if (asked === ReviewLoop.STOP) return card('stopped');
      // 승인만 기다리는 회차: 검토 · Moda 판단의 피드백은 고친다(서버가 승인을 거둔다). 기계 검사는 승인 뒤에 낼 것
      // (설정 바꾸기의 continue 등)이 아직 없을 수 있어 그대로 카드로
      if (s.root !== Task.DONE && stage.stage === ReviewLoop.QA) return card('waiting');
      if (s.before.length + 1 >= s.roundsMax) return card('rounds');
      const stalled = ReviewLoop.stalled(stage, s.before.at(-1));
      if (stalled && s.replanned) return card('stalled');
      return { step: fix, stages, stopped: null, replan: stalled || asked === ReviewLoop.REPLAN };
    };
    const first = [...(s.missing ?? []), ...s.qa];
    if (first.length > 0)
      return fail(
        {
          stage: ReviewLoop.QA,
          ok: false,
          notes: first.slice(0, ReviewLoop.NOTES_MAX),
          score: null,
        },
        ChatResult.QA_FIX,
      );
    stages.push({ stage: ReviewLoop.QA, ok: true, notes: [...(s.afterDeploy ?? [])], score: null });
    if (!s.reviewer) {
      stages.push({ stage: ReviewLoop.REVIEW, ok: false, notes: ['검토자가 없어요'], score: null });
      return card('unfinished');
    }
    if (s.reviewStatus === null)
      return { step: ChatResult.REVIEW, stages, stopped: null, replan: false };
    const review = ReviewLoop.stageOf(ReviewLoop.REVIEW, s.reviewStatus, s.review);
    // 끝나지 못했거나 판정을 읽지 못한 검토는 무엇을 고칠지 몰라 다시 맡기지 않는다 (통과하지 못한 채 카드로)
    if (s.review === null || s.review.verdict === ChatReview.UNKNOWN) {
      stages.push(review);
      return card('unfinished');
    }
    if (!review.ok) return fail(review, ChatResult.REVIEW_FIX);
    stages.push(review);
    if (s.acceptStatus === null)
      return { step: ChatResult.ACCEPT, stages, stopped: null, replan: false };
    const accept = ReviewLoop.stageOf(ReviewLoop.ACCEPT, s.acceptStatus, s.accept);
    if (s.accept === null || s.accept.verdict === ChatReview.UNKNOWN) {
      stages.push(accept);
      return card('unfinished');
    }
    if (!accept.ok) return fail(accept, ChatResult.ACCEPT_FIX, s.accept.next ?? null);
    stages.push(accept);
    return card(null);
  }

  /** 카드에 남길 기록: 앞서 고친 회차들 + 이번 회차. 세 단계를 모두 지나 통과해야 passed */
  static trail(
    before: readonly ReviewStage[][],
    stages: readonly ReviewStage[],
    stopped: string | null,
  ): ReviewTrail {
    const passed = stages.length === 3 && stages.every((s) => s.ok);
    const rounds = [...before, [...stages]];
    return {
      passed,
      stopped: passed ? null : (stopped ?? 'unfinished'),
      rounds,
      best: passed ? rounds.length - 1 : ReviewLoop.best(rounds),
    };
  }

  /**
   * 회차들 가운데 가장 나은 회차 (0부터): 통과한 단계가 많은 쪽, 같으면 마지막 점수(Moda 판단 → 검토)가 높은 쪽,
   * 같으면 나중 회차. 회차가 없으면 null
   */
  static best(rounds: readonly (readonly ReviewStage[])[]): number | null {
    let best: number | null = null;
    rounds.forEach((stages, i) => {
      if (best === null || ReviewLoop.rank(stages) >= ReviewLoop.rank(rounds[best] ?? [])) best = i;
    });
    return best;
  }

  /** 회차 하나의 순위: 통과한 단계 수를 앞에, 그 뒤 점수 (1~5) */
  private static rank(stages: readonly ReviewStage[]): number {
    const ok = stages.filter((s) => s.ok).length;
    const score = [...stages].reverse().find((s) => s.score !== null)?.score ?? 0;
    return ok * 10 + score;
  }

  /** 회차들을 한 줄씩 (Moda 판단 · 고치기 지시문의 자료): "1회차: 기계 검사 통과 · 검토 점수 3점 떨어짐" */
  static history(rounds: readonly (readonly ReviewStage[])[]): string | null {
    if (rounds.length === 0) return null;
    const best = ReviewLoop.best(rounds);
    return rounds
      .map((stages, i) => {
        const parts = stages.map(
          (s) =>
            `${ReviewLoop.label(s.stage)} ${s.score !== null ? `${s.score}점 ` : ''}${s.ok ? '통과' : '떨어짐'}`,
        );
        return `- ${i + 1}회차${i === best ? ' (지금까지 가장 나음)' : ''}: ${parts.join(' · ')}`;
      })
      .join('\n');
  }

  /**
   * 이번 검토 루프의 회차 작업들 (오래된 것부터, 지금 회차 포함): 끝의 이어진 고친 회차와 그 앞의 처음 회차.
   * trail.rounds와 같은 순서라 가장 나은 회차의 작업을 찾는다 (앞의 결과물을 카드에 고를 때)
   */
  static turnsIn<T extends Pick<ChatTurnRow, 'payload'>>(turns: readonly T[]): T[] {
    const chain: T[] = [];
    for (const turn of [...turns].reverse()) {
      chain.unshift(turn);
      const chat = (turn.payload as { chat?: { fix?: unknown } } | null)?.chat;
      if (chat?.fix !== true) break;
    }
    return chain;
  }

  /** 이어진 고친 회차 가운데 전달 전 검토로 고친 회차의 기록 (오래된 것부터, payload.chat.gate) */
  static roundsIn(previous: readonly Pick<ChatTurnRow, 'payload'>[]): ReviewStage[][] {
    const rounds: ReviewStage[][] = [];
    for (const turn of [...previous].reverse()) {
      const chat = (turn.payload as { chat?: Record<string, unknown> } | null)?.chat;
      if (chat?.fix !== true) break;
      if (Array.isArray(chat.gate) && ReviewLoop.BY.includes(String(chat.fixBy)))
        rounds.unshift(chat.gate as ReviewStage[]);
    }
    return rounds;
  }

  /** 고친 회차의 payload에 그 회차를 연 검토 기록과 방법을 바꿨는지를 남긴다 (Task.declare) */
  static stamp(stages: readonly ReviewStage[], replan = false) {
    return (payload: Readonly<Record<string, unknown>>): Record<string, unknown> => {
      const chat = (payload.chat ?? {}) as Record<string, unknown>;
      return {
        ...payload,
        chat: { ...chat, gate: [...stages], ...(replan ? { replan: true } : {}) },
      };
    };
  }

  /** 이어진 고친 회차 가운데 방법을 바꿔 다시 맡긴 회차가 있는가 */
  static replannedIn(previous: readonly Pick<ChatTurnRow, 'payload'>[]): boolean {
    for (const turn of [...previous].reverse()) {
      const chat = (turn.payload as { chat?: Record<string, unknown> } | null)?.chat;
      if (chat?.fix !== true) return false;
      if (chat.replan === true) return true;
    }
    return false;
  }

  /** 카드에 남긴 기록 (approvals.payload.gate). 없으면 null */
  static trailOf(payload: unknown): ReviewTrail | null {
    const gate = (payload as { gate?: unknown } | null)?.gate as ReviewTrail | undefined;
    return gate && Array.isArray(gate.rounds) ? gate : null;
  }

  /** 떨어진 단계를 고칠 지시문 틀 result-fix의 자리 */
  static fixFields(
    stage: ReviewStage,
    review: ChatReviewVerdict | null,
    round: number,
    max: number,
    more: { replan?: boolean; history?: string | null } = {},
  ): Record<string, string | null> {
    const base = review
      ? ChatReview.fixFields(review)
      : { summary: null, fixes: stage.notes.map((n) => `- ${n}`).join('\n'), unmet: null };
    return {
      ...base,
      fixes: base.fixes || stage.notes.map((n) => `- ${n}`).join('\n'),
      stage: ReviewLoop.label(stage.stage),
      round: String(round),
      max: String(max),
      replan: more.replan ? 'true' : null,
      history: more.history ?? null,
    };
  }

  /** 단계의 이름 (작업 제목 · 지시문) */
  static label(stage: string): string {
    const labels: Record<string, string> = {
      [ReviewLoop.QA]: '기계 검사',
      [ReviewLoop.REVIEW]: '검토 점수',
      [ReviewLoop.ACCEPT]: 'Moda 판단',
    };
    return labels[stage] ?? stage;
  }

  /** 검토 · 대표 확인 한 단계: pass면 통과, 아니면 고칠 것(없으면 못 채운 조건 · 까닭)을 남긴다 */
  private static stageOf(
    stage: string,
    status: string,
    verdict: ChatReviewVerdict | null,
  ): ReviewStage {
    if (verdict === null)
      return { stage, ok: false, notes: [`끝나지 못했어요 (${status})`], score: null };
    if (verdict.verdict === ChatReview.PASS)
      return { stage, ok: true, notes: [], score: verdict.score };
    const unmet = verdict.checklist.filter((l) => !l.ok).map((l) => l.item);
    const notes = verdict.fixes.length > 0 ? verdict.fixes : unmet;
    return {
      stage,
      ok: false,
      notes: (notes.length > 0 ? notes : [verdict.summary || '판정을 읽지 못했어요']).map((n) =>
        ReviewLoop.cut(n),
      ),
      score: verdict.score,
    };
  }

  /**
   * 고쳐도 나아지지 않았는가 (정체, 2026-11-20 점수로 판정의 "정체면 넘김"): 앞 회차도 같은 단계에서 떨어졌고
   * 점수가 오르지 않았다 (점수가 없으면 남은 문제가 그대로)
   */
  private static stalled(stage: ReviewStage, last: readonly ReviewStage[] | undefined): boolean {
    const before = last?.find((s) => s.stage === stage.stage && !s.ok);
    if (!before) return false;
    if (before.score !== null && stage.score !== null) return stage.score <= before.score;
    return [...before.notes].sort().join('\n') === [...stage.notes].sort().join('\n');
  }

  private static cut(text: string): string {
    return text.trim().slice(0, ReviewLoop.NOTE_MAX);
  }
}
