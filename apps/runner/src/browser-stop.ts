import { lstat, readFile } from 'node:fs/promises';
import { ButtonRef } from './browser-page';
import { LoginFormRef } from './login-form-ref';
import { OriginRule } from './origin-rule';
import { PageChecks } from './page-checks';

/** 멈춘 자리를 읽지 못함 (모양이 틀림). 누를 것을 붙잡지 않는다 */
export class BrowserStopProblem extends Error {}

// AI가 멈춘 자리 (moida-browse 스킬). AI는 결재를 올리지 않고 작업 폴더에 browser-stop.json을 쓰고 끝낸다:
//   { "stop": "final_click", "page_url": "...", "button": { "role": "button", "name": "게시", "nth": 0 }, "note": "...",
//     "check": ["홍길동", "50,000원"], "human": ["카드 번호", "인증 번호"] }
//   { "stop": "login", "page_url": "...", "reason": "캡차" }
//   { "stop": "click_plan", "page_url": "...", "plan": { "summary": "네이버 지도 '대구 여행' 목록에 12곳 저장", "count": 12 } }
//   { "stop": "login", "page_url": "...", "form": { "fields": [{ "kind": "id", "role": "textbox", "name": "아이디" }, …],
//     "submit": { "role": "button", "name": "로그인" } } }
//   { "stop": "origins", "page_url": "...", "origins": ["https://static.cdninstagram.com"], "note": "해시태그 화면이 비었어요" }
//   { "stop": "upload", "page_url": "...", "field": { "role": "button", "name": "사진", "nth": 0 }, "files": ["<결과물 id>", …], "note": "..." }
//   { "stop": "help", "page_url": "...", "reason": "발행 버튼 위치를 모르겠어요", "ask": "카테고리를 골라 주세요" }
// help는 같이 하기다 (2026-11-30): 막혔거나 사람이 골라야 할 때. 러너가 그 탭을 남기고 같이 하기 결재(browser.site.help)를 올린다.
// 관리자가 대화 카드의 화면에서 직접 하거나 말을 남기고 "이어서 하기"(수정 요청)면 같은 작업이 그 탭에서 이어서 돈다.
// upload는 파일 칸 앞이다 (2026-11-30, 원칙 7): 러너가 그 칸을 붙잡고 같은 대화의 결과물(10개까지)을 받아 승인을 올린다.
// 승인되면 러너가 그 칸에 그 파일만 넣고 같은 작업이 이어서 돈다 (UploadFiles · BrowserUploads).
// origins는 허용 출처 밖의 파일이 막혀 화면이 비거나 깨진 자리다 (2026-11-29): 러너가 이 일에서 실제로 막힌 출처만 골라
// 허용 출처 더하기 결재를 올린다(StopHold.origins). 광고 · 추적 출처는 적지 않는다 (moida-browse).
// login은 사람이 해야 하는 화면이다 (2026-11-17 넓힘): 로그인뿐 아니라 가입 · 본인 인증 · 캡차 · 새 기기 확인. reason은 그 까닭 (없으면 로그인).
// form은 그 화면의 로그인 칸 (로그인 카드, 2026-11-19): 칸마다 종류 · 역할 · 이름만 적고 값은 적지 않는다. 관리자가 카드의 칸에 넣은 값은
// AI 없이 러너가 그 칸에 넣는다 (LoginRunner). 모양이 틀리면 form만 버린다 (화면에서 직접 로그인으로).
// click_plan은 같은 사이트에서 마지막 버튼을 여러 번 누르는 일의 계획이다 (F2, 2026-11-21): 승인되면 같은 일이 이어서 돌고
// AI가 버튼마다 browser_press로 요청하면 러너가 누른다 (PressLoop). summary는 무엇을, count는 몇 번 (1~50).
// human은 사람이 넣을 칸의 이름이다 (final_click만, 개인정보 규칙 ① 2026-11-28): 결제 수단 · 본인 인증 번호 · 주민번호 칸은 AI가
// 채우지 않고 멈춘다. 관리자가 승인 카드의 화면에서 넣고 승인하면 러너가 누른다 (AI는 그 페이지로 돌아가지 않는다).
// check는 누르기 전 확인할 화면의 글자다 (final_click만, 2026-11-24, PageChecks): 러너가 붙잡을 때와 누르기 직전에 화면에 있는지 본다.
// 러너(AI 없음)가 읽어 버튼을 다시 찾아 붙잡거나(결재된 클릭) 로그인 필요 · 계획 결재를 올린다. 믿지 않는 입력이라 모양을 본다.
export class BrowserStop {
  static readonly FILE = 'browser-stop.json';
  private static readonly SIZE_MAX = 10_000;
  private static readonly ROLE = /^[a-z]{1,40}$/;
  private static readonly REASON_MAX = 30;
  private static readonly PLAN_MAX = 50;
  /** 출처: http(s)://호스트[:포트] (서버의 사이트 출처 규칙과 같다) */
  private static readonly ORIGINS_MAX = 10;
  /** 한 번에 올리는 파일 수 (UploadFiles와 같다) */
  private static readonly FILES_MAX = 10;
  /** 같이 하기의 까닭 · 물음 (help만) */
  private static readonly HELP_REASON_MAX = 200;
  private static readonly HELP_ASK_MAX = 300;
  private static readonly UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  private constructor(
    /** final_click · login · click_plan · origins */
    readonly kind: 'final_click' | 'login' | 'click_plan' | 'origins' | 'upload' | 'help',
    readonly pageUrl: string,
    /** 마지막 버튼 (final_click만) */
    readonly button: ButtonRef | null,
    readonly note: string | null,
    /** 사람이 해야 하는 까닭 (login만, 승인 메모 · 카드 제목에 보인다). 없으면 로그인 */
    readonly reason: string | null = null,
    /** 로그인 칸 (login만). 없거나 모양이 틀리면 null */
    readonly form: LoginFormRef | null = null,
    /** 누르기 계획 (click_plan만) */
    readonly plan: { summary: string; count: number } | null = null,
    /** 누르기 전 확인할 화면의 글자 (final_click만) */
    readonly checks: readonly string[] = [],
    /** 사람이 넣을 칸의 이름 (final_click만, 개인정보 규칙 ①: 결제 수단 · 본인 인증 번호 · 주민번호) */
    readonly human: readonly string[] = [],
    /** 막혀서 더해 달라는 출처 (origins만) */
    readonly origins: readonly string[] = [],
    /** 올릴 결과물 id (upload만, button에 파일 칸) */
    readonly files: readonly string[] = [],
    /** 같이 하기의 까닭과 물음 (help만) */
    readonly help: { reason: string; ask: string | null } | null = null,
  ) {}

  /** 파일을 읽는다. 없으면 null (AI가 멈추지 않고 끝냈다). 링크 · 큰 파일 · 틀린 모양은 BrowserStopProblem */
  static async read(path: string): Promise<BrowserStop | null> {
    const info = await lstat(path).catch(() => null);
    if (info === null) return null;
    if (!info.isFile() || info.size > BrowserStop.SIZE_MAX)
      throw new BrowserStopProblem(`${BrowserStop.FILE}가 보통 파일이 아니거나 너무 커요`);
    let raw: unknown;
    try {
      raw = JSON.parse(await readFile(path, 'utf8'));
    } catch {
      throw new BrowserStopProblem(`${BrowserStop.FILE}가 JSON이 아니에요`);
    }
    return BrowserStop.of(raw);
  }

  static of(raw: unknown): BrowserStop {
    const r = (raw ?? {}) as Record<string, unknown>;
    const url = typeof r.page_url === 'string' ? r.page_url.trim() : '';
    if (!/^https?:\/\//i.test(url) || url.length > 2000 || !URL.canParse(url))
      throw new BrowserStopProblem('page_url은 http · https 주소여야 해요');
    const note = typeof r.note === 'string' && r.note.trim() ? r.note.trim().slice(0, 500) : null;
    if (r.stop === 'login')
      return new BrowserStop(
        'login',
        url,
        null,
        note,
        BrowserStop.reasonOf(r),
        LoginFormRef.of(r.form),
      );
    if (r.stop === 'click_plan')
      return new BrowserStop('click_plan', url, null, note, null, null, BrowserStop.planOf(r));
    if (r.stop === 'origins')
      return new BrowserStop(
        'origins',
        url,
        null,
        note,
        null,
        null,
        null,
        [],
        [],
        BrowserStop.originsOf(r),
      );
    if (r.stop === 'upload') {
      const field = BrowserStop.buttonOf(r.field, 'field');
      const files = BrowserStop.filesOf(r.files);
      return new BrowserStop('upload', url, field, note, null, null, null, [], [], [], files);
    }
    if (r.stop === 'help') {
      const help = BrowserStop.helpOf(r);
      return new BrowserStop('help', url, null, note, null, null, null, [], [], [], [], help);
    }
    if (r.stop !== 'final_click')
      throw new BrowserStopProblem(
        'stop은 final_click · login · click_plan · origins · upload · help 중 하나예요',
      );
    const button = BrowserStop.buttonOf(r.button, 'button');
    const checks = PageChecks.of(r.check);
    if (typeof checks === 'string') throw new BrowserStopProblem(checks);
    const human = BrowserStop.humanOf(r.human);
    return new BrowserStop('final_click', url, button, note, null, null, null, checks, human);
  }

  /** 역할 · 이름 · 순번 (마지막 버튼 button, 파일 칸 field) */
  private static buttonOf(raw: unknown, what: string): ButtonRef {
    const b = (raw ?? {}) as Record<string, unknown>;
    const role = typeof b.role === 'string' ? b.role.trim().toLowerCase() : '';
    const name = typeof b.name === 'string' ? b.name.trim() : '';
    const nth = b.nth === undefined ? 0 : b.nth;
    if (!BrowserStop.ROLE.test(role))
      throw new BrowserStopProblem(`${what}.role은 button · link 같은 역할이에요`);
    if (name.length === 0 || name.length > 200)
      throw new BrowserStopProblem(`${what}.name은 1~200자예요`);
    if (typeof nth !== 'number' || !Number.isInteger(nth) || nth < 0 || nth > 50)
      throw new BrowserStopProblem(`${what}.nth는 0~50이에요`);
    // 버튼이 든 iframe (2026-11-30): name · id 또는 주소의 경로. 없으면 러너가 모든 프레임에서 하나뿐인 것을 찾는다
    const frame = typeof b.frame === 'string' ? b.frame.trim() : '';
    if (b.frame !== undefined && b.frame !== null && (frame.length === 0 || frame.length > 200))
      throw new BrowserStopProblem(`${what}.frame은 1~200자예요`);
    return new ButtonRef(role, name, nth, frame || null);
  }

  /** 같이 하기: 까닭(1~200자, 꼭)과 물음(300자까지, 없어도 됨). 한 줄로 다듬는다 */
  private static helpOf(r: Record<string, unknown>): { reason: string; ask: string | null } {
    const line = (v: unknown, max: number) =>
      typeof v === 'string'
        ? v
            .replace(/[\p{Cc}]/gu, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, max)
        : '';
    const reason = line(r.reason, BrowserStop.HELP_REASON_MAX);
    if (!reason) throw new BrowserStopProblem('help의 reason은 막힌 까닭 한 줄이에요');
    const ask = line(r.ask, BrowserStop.HELP_ASK_MAX);
    return { reason, ask: ask || null };
  }

  /** 올릴 결과물 id: 1~10개 (같은 것은 한 번) */
  private static filesOf(raw: unknown): readonly string[] {
    const ids = Array.isArray(raw) ? raw.map((v) => (typeof v === 'string' ? v.trim() : '')) : [];
    if (
      ids.length === 0 ||
      ids.length > BrowserStop.FILES_MAX ||
      ids.some((id) => !BrowserStop.UUID.test(id))
    )
      throw new BrowserStopProblem(`files는 결과물 id(output_id) 1~${BrowserStop.FILES_MAX}개예요`);
    return [...new Set(ids.map((id) => id.toLowerCase()))];
  }

  /** 사람이 넣을 칸: 화면에 보이는 칸 이름 (1~40자, 5개까지). 틀린 모양이면 BrowserStopProblem */
  private static humanOf(raw: unknown): readonly string[] {
    if (raw === undefined || raw === null) return [];
    const names = Array.isArray(raw) ? raw.map((n) => (typeof n === 'string' ? n.trim() : '')) : [];
    if (!Array.isArray(raw) || names.length > 5 || names.some((n) => !n || n.length > 40))
      throw new BrowserStopProblem('human은 칸 이름(1~40자) 5개까지의 목록이에요');
    return [...new Set(names)];
  }

  /** 막힌 출처: http(s)://호스트 모양 1~10개 (소문자 · 끝의 / 없이). 틀린 모양이면 BrowserStopProblem */
  private static originsOf(r: Record<string, unknown>): readonly string[] {
    const raw = Array.isArray(r.origins) ? r.origins : [];
    const list = raw.map((o) =>
      typeof o === 'string' ? o.trim().toLowerCase().replace(/\/+$/, '') : '',
    );
    if (
      list.length === 0 ||
      list.length > BrowserStop.ORIGINS_MAX ||
      list.some((o) => OriginRule.problem(o) !== null)
    )
      throw new BrowserStopProblem(
        `origins는 https://호스트(경로 없이)나 https://*.도메인 모양 1~${BrowserStop.ORIGINS_MAX}개예요`,
      );
    return [...new Set(list)];
  }

  /** 누르기 계획: 한 줄로 다듬은 요약(1~300자)과 횟수(1~50) */
  private static planOf(r: Record<string, unknown>): { summary: string; count: number } {
    const p = (r.plan ?? {}) as Record<string, unknown>;
    const summary =
      typeof p.summary === 'string' ? p.summary.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
    if (!summary) throw new BrowserStopProblem('plan.summary는 무엇을 누르는지 한 줄이에요');
    const count = p.count;
    if (
      typeof count !== 'number' ||
      !Number.isInteger(count) ||
      count < 1 ||
      count > BrowserStop.PLAN_MAX
    )
      throw new BrowserStopProblem(`plan.count는 1~${BrowserStop.PLAN_MAX}이에요`);
    return { summary, count };
  }

  /** 까닭 한마디: 한 줄 · 괄호 없이 · 짧게 (승인 메모의 "확인 필요(까닭)"에 들어간다). 비었으면 null */
  private static reasonOf(r: Record<string, unknown>): string | null {
    if (typeof r.reason !== 'string') return null;
    const reason = r.reason
      .replace(/[()\p{Cc}]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, BrowserStop.REASON_MAX)
      .trim();
    return reason || null;
  }
}
