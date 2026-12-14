import { SourceTier } from '../../platform';
import type { ClaimTaskRow } from './source.repository';

/** 결과 글의 주장 하나: 주장 · 출처 주소들 · 날짜(YYYY-MM-DD, 없으면 null) */
export type Claim = { text: string; urls: string[]; date: string | null };

/** 하네스 검사 한 줄 (result.checks, 결과 카드 · 검토 루프 1단계가 읽는다) */
type CheckLine = { name: string; ok: boolean; how: string; retried: boolean };

// 결과의 출처 검사 (Moida 2 찾기 F3, 2026-12-02). 상태 없음.
// 에이전트는 답 끝에 "출처:" 단락을 쓴다 (한 줄에 주장 하나: "- 주장 — 주소 (YYYY-MM-DD)", 지시문 틀 sources). 서버가 submit_result에서
// 그 단락을 읽어 한 줄의 검사(이름 "출처")를 result.checks에 더한다. 떨어뜨리는 것: 출처가 없는 주장 · 이 일(과 그 아래)에서 읽지 않은 주소 ·
// 지시서의 기간(freshDays)보다 오래된 날짜 · 숫자가 든 핵심 주장인데 약한 출처(커뮤니티 · 모름) 하나뿐. 리서치 에이전트의 일은 단락이 꼭 있어야 한다.
// 단락은 답에 그대로 남아 관리자에게 출처 목록으로 보인다. 페이지에 그 말이 실제로 있는지는 보지 않는다 (검토 점수가 본다)
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. 결과 받기가 쓴다
export class ClaimCheck {
  static readonly NAME = '출처';
  private static readonly CLAIMS_MAX = 20;
  private static readonly HOW_MAX = 80;
  private static readonly HEAD = /^[ \t]*(?:#{1,4}[ \t]*)?출처[ \t]*[:：]?[ \t]*$/m;
  private static readonly URL = /https?:\/\/[^\s)>\]"'<]+/g;
  private static readonly DATE = /(\d{4})[-.](\d{1,2})[-.](\d{1,2})/;
  private static readonly ITEM = /^[ \t]*(?:[-*•]|\d+[.)])[ \t]+/;
  private static readonly DAY_MS = 86_400_000;

  /** 답 글의 출처 단락 (없으면 빈 목록) */
  static parse(text: string): Claim[] {
    const head = ClaimCheck.HEAD.exec(text);
    if (!head) return [];
    const lines = text.slice(head.index + head[0].length).split('\n');
    const claims: Claim[] = [];
    for (const line of lines) {
      if (line.trim() === '') {
        if (claims.length > 0) break;
        continue;
      }
      if (!ClaimCheck.ITEM.test(line)) break;
      const urls = [...line.matchAll(ClaimCheck.URL)].map((m) => m[0].replace(/[.,;]+$/, ''));
      const date = ClaimCheck.DATE.exec(line);
      const body = line
        .replace(ClaimCheck.ITEM, '')
        .replace(ClaimCheck.URL, '')
        .replace(ClaimCheck.DATE, '')
        .replace(/[()[\]—–:,·|]+[ \t]*$/g, '')
        .replace(/[ \t]+[—–-][ \t]*$/, '')
        .trim();
      claims.push({
        text: body.slice(0, 300),
        urls,
        date: date ? `${date[1]}-${date[2]?.padStart(2, '0')}-${date[3]?.padStart(2, '0')}` : null,
      });
      if (claims.length >= ClaimCheck.CLAIMS_MAX) break;
    }
    return claims;
  }

  /**
   * 출처를 꼭 써야 하는 일인가: 지시서에 자료의 기간(fresh_days)을 적어 나눈 조사 일 (검토 · 검증 일은 빼고).
   * 리서치 에이전트의 일이던 것을 2026-12-14 Moda 하나로 바꾸며 지시서로 정한다
   */
  static required(task: ClaimTaskRow): boolean {
    return task.fresh_days !== null && task.kind === 'general' && !task.judging;
  }

  /**
   * 검사 한 줄. 출처 단락이 없고 꼭 써야 하는 일이 아니면 null (검사하지 않음).
   * pages: 이 일과 그 아래 일들이 읽은 페이지 (SourceRepository.pagesIn)
   */
  static judge(
    claims: readonly Claim[],
    pages: readonly { url: string | null; asked: string | null; tier: string | null }[],
    task: ClaimTaskRow,
    now: Date,
  ): CheckLine | null {
    if (claims.length === 0)
      return ClaimCheck.required(task)
        ? ClaimCheck.line(false, '답 끝에 출처 단락(주장 · 읽은 주소)이 없음')
        : null;
    const read = new Map<string, string>();
    for (const p of pages) {
      const tier = p.tier ?? 'unknown';
      for (const u of [p.url, p.asked]) if (u) read.set(ClaimCheck.key(u), tier);
    }
    const since =
      task.fresh_days === null
        ? null
        : new Date(now.getTime() - task.fresh_days * ClaimCheck.DAY_MS);
    const problems: string[] = [];
    for (const claim of claims) {
      const label = claim.text.slice(0, 20) || '주장';
      if (claim.urls.length === 0) {
        problems.push(`출처 없음: ${label}`);
        continue;
      }
      const unread = claim.urls.filter((u) => !read.has(ClaimCheck.key(u)));
      if (unread.length > 0) problems.push(`읽지 않은 주소: ${label}`);
      if (since && claim.date && new Date(claim.date) < since)
        problems.push(`오래된 출처: ${label}`);
      const tiers = claim.urls.map((u) => read.get(ClaimCheck.key(u)) ?? 'unknown');
      const domains = new Set(claim.urls.map((u) => SourceTier.hostOf(u)));
      if (/\d/.test(claim.text) && !tiers.some((t) => SourceTier.strong(t)) && domains.size < 2)
        problems.push(`약한 출처 하나: ${label}`);
    }
    if (problems.length === 0)
      return ClaimCheck.line(true, `주장 ${claims.length}개 · 읽은 출처로 확인`);
    return ClaimCheck.line(false, `${problems.length}건 · ${problems.join(' · ')}`);
  }

  /** 검사 한 줄을 결과의 하네스 검사에 더한다 (같은 이름이 있으면 바꾼다) */
  static attach(
    result: Readonly<Record<string, unknown>>,
    check: CheckLine | null,
  ): Readonly<Record<string, unknown>> {
    if (check === null) return result;
    const before = Array.isArray(result.checks) ? (result.checks as { name?: unknown }[]) : [];
    return { ...result, checks: [...before.filter((c) => c?.name !== ClaimCheck.NAME), check] };
  }

  /** 주소를 맞춰 보는 열쇠: 호스트 소문자 · www. 빼기 · 조각(#) 빼기 · 끝의 / 빼기 */
  static key(url: string): string {
    try {
      const u = new URL(url);
      const host = u.hostname.toLowerCase().replace(/^www\./, '');
      const path = u.pathname.replace(/\/+$/, '');
      return `${host}${path}${u.search}`;
    } catch {
      return url.trim();
    }
  }

  private static line(ok: boolean, how: string): CheckLine {
    return { name: ClaimCheck.NAME, ok, how: how.slice(0, ClaimCheck.HOW_MAX), retried: false };
  }
}
