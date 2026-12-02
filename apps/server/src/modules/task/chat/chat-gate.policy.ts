import { Task } from '../task/task';
import type { ChatGateStage, ChatGateTrail, ChatReviewVerdict } from './chat.view';
import type { ChatTurnRow } from './chat-history.policy';
import { ChatResult } from './chat-result.policy';
import { ChatReview } from './chat-review.policy';

/** 가라앉은 회차의 세 단계 재료 (ChatResultService가 모아 ChatGate.judge에 넘긴다) */
export type ChatGateInput = {
  /** 지금 회차 맨 위 작업의 상태 */
  root: string | null;
  /** 1단계: 이번 회차의 하네스 검사 가운데 떨어진 것 (ChatGate.qaOf) */
  qa: readonly string[];
  /** 1단계를 지났을 때 남기는 것: 앱 QA가 테스트용 응답으로 대신해 배포 뒤 확인할 것 (ChatGate.afterDeployOf) */
  afterDeploy?: readonly string[];
  /** 2단계: 검토자가 있는가, 검토 작업의 상태와 판정 (끝나지 않았으면 null) */
  reviewer: boolean;
  reviewStatus: string | null;
  review: ChatReviewVerdict | null;
  /** 3단계: 대표 확인 작업의 상태와 판정 (ChatGate.acceptOf) */
  acceptStatus: string | null;
  accept: ChatReviewVerdict | null;
  /** 앞서 떨어져 고친 회차들의 기록 (ChatGate.roundsIn)과 고치는 횟수의 한도 (대표의 review_rounds) */
  before: readonly ChatGateStage[][];
  roundsMax: number;
};

// 전달 전 검토 (2026-11-29, 사용자 "대표가 최소한 3번의 검토 이후에 나한테 줘야지"). 상태 없음.
// 만든 것을 내는 회차(받을 것이 answer가 아니고 카드에 실을 것이 있음)는 세 단계를 차례로 모두 통과해야 카드에 "통과"로 실린다:
//   1 기계 검사 · QA (러너의 result.checks: 결과물 파일 · 앱 코드 규칙 · 디자인 기준 · 결과 화면 · 앱 QA. 떨어짐 · 찍지 못함 · 미검증은 통과가 아님)
//   2 검토자 (다른 엔진의 검토자 짝, 없으면 검토자 역할 에이전트)
//   3 대표 확인 (대표가 완료 조건마다 확인. 확인하지 못한 조건 · 관리자에게 테스트를 맡기는 답은 떨어짐)
// 떨어진 단계가 있으면 그 문제를 실어 대표에게 다시 맡기고(result-fix), 고친 회차는 1단계부터 다시 본다. 고치는 횟수는
// 대표의 review_rounds(기본 3, 1~5)까지. 다 쓰거나 고쳐도 나아지지 않으면(정체) 남은 문제와 함께 "통과하지 못함"으로 카드에 싣는다.
// 승인(원칙 7)은 그대로다: 검토는 카드가 준비됐는지만 정한다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. 결과 결재의 서비스 · 읽기가 함께 쓴다
export class ChatGate {
  static readonly QA = 'qa';
  static readonly REVIEW = 'review';
  static readonly ACCEPT = 'accept';
  /** 고친 회차의 까닭 (payload.chat.fixBy): 검토자는 예전 검토 반영과 같은 값이다 */
  private static readonly BY: readonly string[] = [
    ChatGate.QA,
    ChatResult.BY_REVIEW,
    ChatGate.ACCEPT,
  ];
  static readonly ROUNDS_DEFAULT = 3;
  static readonly ROUNDS_MAX = 5;
  /** 통과로 보지 않는 검사 (ok여도): 찍지 못함 · 미검증 · 확인하지 못함 */
  private static readonly UNSURE = /찍지 못|미검증|검증하지 못|확인하지 못|확인 못|확인할 수 없/;
  /** 대표가 확인하지 못했다고 적은 조건 (ok라고 적어도 떨어짐) */
  private static readonly UNVERIFIED =
    /확인하지 못|확인 못|확인할 수 없|검증하지 못|미검증|모름|알 수 없/;
  /** 관리자에게 테스트 · 확인을 맡기는 말 (코디네이터 요청 2026-11-29: "새로고침해서 삭제해 보시고 알려 주세요") */
  private static readonly ASKS_ADMIN: readonly RegExp[] = [
    /확인해\s*(주세요|주시고|주시면|주실|보세요|보시고|보시면|봐\s*주)/,
    /(눌러|해|써|열어|들어가|새로고침해|테스트해|시험해|실행해|접속해)\s*보(시고|시면|시길|세요|셔야|아\s*주)/,
    /직접\s*(확인|테스트|시험|눌러)/,
    /테스트\s*(부탁|해\s*주)/,
  ];
  private static readonly NOTE_MAX = 300;
  private static readonly NOTES_MAX = 10;

  /** 전달 전 검토를 하는 회차인가: 카드에 실을 것이 있고 받을 것이 짧은 답이 아니다 */
  static gated(deliver: string | null, items: number): boolean {
    return items > 0 && deliver !== 'answer';
  }

  /** 1단계: 이번 회차의 하네스 검사 가운데 통과가 아닌 것 ("이름: 어떻게") */
  static qaOf(results: readonly unknown[]): string[] {
    const failed: string[] = [];
    for (const result of results) {
      const checks = (result as { checks?: unknown } | null)?.checks;
      for (const raw of Array.isArray(checks) ? checks : []) {
        const c = (raw ?? {}) as { name?: unknown; ok?: unknown; how?: unknown };
        const how = typeof c.how === 'string' ? c.how : '';
        if (c.ok === true && !ChatGate.UNSURE.test(how)) continue;
        failed.push(ChatGate.cut(`${String(c.name ?? '검사')}: ${how || '떨어짐'}`));
      }
    }
    return [...new Set(failed)].slice(0, ChatGate.NOTES_MAX);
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
        if (typeof item === 'string' && item.trim()) out.push(ChatGate.cut(item));
    }
    return [...new Set(out)].slice(0, ChatGate.NOTES_MAX);
  }

  /** 답에서 관리자에게 테스트 · 확인을 맡기는 말 (없으면 null) */
  static askedAdmin(answer: string): string | null {
    for (const pattern of ChatGate.ASKS_ADMIN) {
      const found = pattern.exec(answer);
      if (found) return found[0];
    }
    return null;
  }

  /**
   * 3단계 대표 확인의 판정: result-accept의 JSON (ChatReview.parse) 위에 서버 규칙 둘 —
   * 확인하지 못했다고 적은 조건은 떨어진 조건이고, 회차의 답이 관리자에게 테스트를 맡기면 떨어진다. 조건을 하나도 보지 않았으면 떨어진다
   */
  static acceptOf(text: string, answer: string): ChatReviewVerdict {
    const parsed = ChatReview.parse(text);
    const checklist = parsed.checklist.map((line) =>
      line.ok && ChatGate.UNVERIFIED.test(`${line.item} ${line.note}`)
        ? { ...line, ok: false, score: line.score === null ? null : Math.min(line.score, 2) }
        : line,
    );
    const unmet = checklist
      .filter((line) => !line.ok)
      .map((line) => ChatGate.cut(`${line.item}${line.note ? `: ${line.note}` : ''}`));
    const asked = ChatGate.askedAdmin(answer);
    const extra = [
      ...(asked
        ? [
            `답이 관리자에게 테스트를 맡김("${asked}"): 시스템이 확인하게 바꾸고 답에서 그 부탁을 뺀다`,
          ]
        : []),
      ...(parsed.verdict !== ChatReview.UNKNOWN && checklist.length === 0
        ? ['완료 조건을 하나씩 확인하지 않음']
        : []),
    ];
    const failed = unmet.length > 0 || extra.length > 0;
    if (parsed.verdict === ChatReview.UNKNOWN || (!failed && parsed.verdict === ChatReview.PASS))
      return { ...parsed, checklist, fixes: [...parsed.fixes, ...extra] };
    const fixes = [...new Set([...parsed.fixes, ...extra, ...(parsed.fixes.length ? [] : unmet)])];
    return {
      ...parsed,
      verdict: parsed.verdict === ChatReview.REJECT ? ChatReview.REJECT : ChatReview.FIX,
      checklist,
      fixes: fixes.slice(0, ChatGate.NOTES_MAX),
    };
  }

  /**
   * 다음에 할 일과 이번 검토 회차의 기록. 단계는 차례로: 1이 떨어지면 2 · 3을 보지 않고 고친다.
   * 고칠 수 있는 때: 회차가 끝났고(승인을 기다리는 회차는 새 회차를 열 수 없다) 한도가 남았고 정체가 아님
   */
  static judge(s: ChatGateInput): {
    step: string;
    stages: ChatGateStage[];
    stopped: string | null;
  } {
    const stages: ChatGateStage[] = [];
    if (s.root !== Task.DONE && s.root !== Task.WAITING)
      return { step: ChatResult.CARD, stages, stopped: 'unfinished' };
    const fail = (stage: ChatGateStage, fix: string) => {
      stages.push(stage);
      const stopped =
        s.root !== Task.DONE
          ? 'waiting'
          : s.before.length >= s.roundsMax
            ? 'rounds'
            : ChatGate.stalled(stage, s.before.at(-1))
              ? 'stalled'
              : null;
      return { step: stopped === null ? fix : ChatResult.CARD, stages, stopped };
    };
    if (s.qa.length > 0)
      return fail(
        { stage: ChatGate.QA, ok: false, notes: [...s.qa], score: null },
        ChatResult.QA_FIX,
      );
    stages.push({ stage: ChatGate.QA, ok: true, notes: [...(s.afterDeploy ?? [])], score: null });
    if (!s.reviewer) {
      stages.push({ stage: ChatGate.REVIEW, ok: false, notes: ['검토자가 없어요'], score: null });
      return { step: ChatResult.CARD, stages, stopped: 'unfinished' };
    }
    if (s.reviewStatus === null) return { step: ChatResult.REVIEW, stages, stopped: null };
    const review = ChatGate.stageOf(ChatGate.REVIEW, s.reviewStatus, s.review);
    // 끝나지 못했거나 판정을 읽지 못한 검토는 무엇을 고칠지 몰라 다시 맡기지 않는다 (통과하지 못한 채 카드로)
    if (s.review === null || s.review.verdict === ChatReview.UNKNOWN) {
      stages.push(review);
      return { step: ChatResult.CARD, stages, stopped: 'unfinished' };
    }
    if (!review.ok) return fail(review, ChatResult.REVIEW_FIX);
    stages.push(review);
    if (s.acceptStatus === null) return { step: ChatResult.ACCEPT, stages, stopped: null };
    const accept = ChatGate.stageOf(ChatGate.ACCEPT, s.acceptStatus, s.accept);
    if (s.accept === null || s.accept.verdict === ChatReview.UNKNOWN) {
      stages.push(accept);
      return { step: ChatResult.CARD, stages, stopped: 'unfinished' };
    }
    if (!accept.ok) return fail(accept, ChatResult.ACCEPT_FIX);
    stages.push(accept);
    return { step: ChatResult.CARD, stages, stopped: null };
  }

  /** 카드에 남길 기록: 앞서 고친 회차들 + 이번 회차. 세 단계를 모두 지나 통과해야 passed */
  static trail(
    before: readonly ChatGateStage[][],
    stages: readonly ChatGateStage[],
    stopped: string | null,
  ): ChatGateTrail {
    const passed = stages.length === 3 && stages.every((s) => s.ok);
    return {
      passed,
      stopped: passed ? null : (stopped ?? 'unfinished'),
      rounds: [...before, [...stages]],
    };
  }

  /** 이어진 고친 회차 가운데 전달 전 검토로 고친 회차의 기록 (오래된 것부터, payload.chat.gate) */
  static roundsIn(previous: readonly Pick<ChatTurnRow, 'payload'>[]): ChatGateStage[][] {
    const rounds: ChatGateStage[][] = [];
    for (const turn of [...previous].reverse()) {
      const chat = (turn.payload as { chat?: Record<string, unknown> } | null)?.chat;
      if (chat?.fix !== true) break;
      if (Array.isArray(chat.gate) && ChatGate.BY.includes(String(chat.fixBy)))
        rounds.unshift(chat.gate as ChatGateStage[]);
    }
    return rounds;
  }

  /** 고친 회차의 payload에 그 회차를 연 검토 기록을 남긴다 (Task.declare) */
  static stamp(stages: readonly ChatGateStage[]) {
    return (payload: Readonly<Record<string, unknown>>): Record<string, unknown> => {
      const chat = (payload.chat ?? {}) as Record<string, unknown>;
      return { ...payload, chat: { ...chat, gate: [...stages] } };
    };
  }

  /** 카드에 남긴 기록 (approvals.payload.gate). 없으면 null */
  static trailOf(payload: unknown): ChatGateTrail | null {
    const gate = (payload as { gate?: unknown } | null)?.gate as ChatGateTrail | undefined;
    return gate && Array.isArray(gate.rounds) ? gate : null;
  }

  /** 떨어진 단계를 고칠 지시문 틀 result-fix의 자리 */
  static fixFields(
    stage: ChatGateStage,
    review: ChatReviewVerdict | null,
    round: number,
    max: number,
  ): Record<string, string | null> {
    const base = review
      ? ChatReview.fixFields(review)
      : { summary: null, fixes: stage.notes.map((n) => `- ${n}`).join('\n'), unmet: null };
    return {
      ...base,
      fixes: base.fixes || stage.notes.map((n) => `- ${n}`).join('\n'),
      stage: ChatGate.label(stage.stage),
      round: String(round),
      max: String(max),
    };
  }

  /** 단계의 이름 (작업 제목 · 지시문) */
  static label(stage: string): string {
    const labels: Record<string, string> = {
      [ChatGate.QA]: '기계 검사 · QA',
      [ChatGate.REVIEW]: '검토자',
      [ChatGate.ACCEPT]: '대표 확인',
    };
    return labels[stage] ?? stage;
  }

  /** 지시문 틀 result-accept의 1 · 2단계 자리 */
  static acceptFields(
    qa: readonly string[],
    review: ChatReviewVerdict | null,
    afterDeploy: readonly string[] = [],
  ) {
    return {
      checks: qa.length > 0 ? qa.map((q) => `- ${q}`).join('\n') : '- 모두 통과',
      afterDeploy: afterDeploy.length > 0 ? afterDeploy.map((a) => `- ${a}`).join('\n') : null,
      review: review
        ? [
            `- 판정: ${ChatReview.line(review)}`,
            ...review.checklist.map(
              (l) => `- ${l.ok ? '채움' : '못 채움'} · ${l.item}${l.note ? ` (${l.note})` : ''}`,
            ),
          ].join('\n')
        : null,
    };
  }

  /** 검토 · 대표 확인 한 단계: pass면 통과, 아니면 고칠 것(없으면 못 채운 조건 · 까닭)을 남긴다 */
  private static stageOf(
    stage: string,
    status: string,
    verdict: ChatReviewVerdict | null,
  ): ChatGateStage {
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
        ChatGate.cut(n),
      ),
      score: verdict.score,
    };
  }

  /**
   * 고쳐도 나아지지 않았는가 (정체, 2026-11-20 점수로 판정의 "정체면 넘김"): 앞 회차도 같은 단계에서 떨어졌고
   * 점수가 오르지 않았다 (점수가 없으면 남은 문제가 그대로)
   */
  private static stalled(
    stage: ChatGateStage,
    last: readonly ChatGateStage[] | undefined,
  ): boolean {
    const before = last?.find((s) => s.stage === stage.stage && !s.ok);
    if (!before) return false;
    if (before.score !== null && stage.score !== null) return stage.score <= before.score;
    return [...before.notes].sort().join('\n') === [...stage.notes].sort().join('\n');
  }

  private static cut(text: string): string {
    return text.trim().slice(0, ChatGate.NOTE_MAX);
  }
}
