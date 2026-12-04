import { existsSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { AgentUser } from './agent-user';
import { IntegrationExec } from './integration-exec';
import { Json } from './json';
import { SHOT_SCRIPT } from './shot-script';

/** 한 화면 크기에서 본 것 (찍기 스크립트의 답 한 칸) */
export class ShotView {
  constructor(
    /** desktop · phone */
    readonly name: string,
    /** 찍은 그림의 경로 (작업 자리 안) */
    readonly path: string,
    /** 잡히지 않은 오류 · 콘솔 오류 (앞의 몇 개) */
    readonly errors: readonly string[],
    /** 열지 못한 까닭 (열었으면 null) */
    readonly loadError: string | null,
    /** 보이는 글자 수 · 그림(img · svg · canvas · video · iframe) 수 */
    readonly text: number,
    readonly media: number,
    /** 화면보다 넓은 만큼(px)과 넘치는 요소 */
    readonly overflow: number,
    readonly wide: readonly string[],
    /** 비어 있는 부품 · 지도 자리 */
    readonly empty: readonly string[],
    /** 이 묶음에 없는 파일 (404) */
    readonly missing: readonly string[],
    /** 어느 화면인가: 그림 이름의 앞부분 ('' 이번 화면 · 'before-' 앞 버전 · 'draft-1-' 시안) */
    readonly page = '',
    /** axe 접근성 위반 (serious · critical, 줄마다 규칙 · 곳 수 · 설명). axe를 돌리지 않았으면 빈 목록 */
    readonly a11y: readonly string[] = [],
  ) {}

  get blank(): boolean {
    return this.text === 0 && this.media === 0;
  }
}

/** 찍을 화면 하나: 그림 이름의 앞부분 · 주소 · 접근성(axe)도 볼지 */
export class ShotPage {
  constructor(
    readonly prefix: string,
    readonly url: string,
    readonly axe: boolean,
  ) {}
}

/** 앞 버전과 견준 한 크기: 바뀐 곳 그림 · 바뀐 몫(0~1) */
export class ShotDiff {
  constructor(
    readonly name: string,
    readonly path: string,
    readonly ratio: number,
  ) {}
}

/** 찍은 결과: 화면 × 크기마다 하나, 앞 버전과 견준 것 */
export class ShotTake {
  constructor(
    readonly views: readonly ShotView[],
    readonly diffs: readonly ShotDiff[],
  ) {}

  of(prefix: string): ShotView[] {
    return this.views.filter((v) => v.page === prefix);
  }
}

// 결과 화면 찍기의 브라우저 (2026-11-28). Playwright(러너의 @playwright/mcp 안의 playwright-core)로 칸의 Chromium을 띄워
// 데스크톱(1280×800) · 폰(390×844) 두 크기로 연다. 스크립트는 agent로 돈다: AI가 만든 화면을 여는 것이라 러너의 권한으로 돌리지 않는다.
// 127.0.0.1의 그 주소 밖으로 나가는 요청은 모두 막고(바깥 글꼴 · 지도 SDK · 분석 스크립트) 센다. 그림은 작업 자리의 .moida/shots/에.
// Chromium이 없으면(러너 이미지 · 내 컴퓨터) null: 찍지 않고 넘어간다.
// P4(docs/운영.md 13.4): 화면 여럿(이번 화면 · 앞 버전 · 시안)을 브라우저 하나로 찍고, axe-core로 접근성을, 앞 버전과 그림을 견준다
export class ShotBrowser {
  static readonly VIEWS = [
    { name: 'desktop', width: 1280, height: 800, mobile: false },
    { name: 'phone', width: 390, height: 844, mobile: true },
  ] as const;
  private static readonly CANDIDATES = [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/opt/pw-browsers/chromium',
  ];
  private static readonly TIMEOUT_MS = 90_000;
  private static readonly REPORT_MAX = 256 * 1024;

  /** 쓸 Chromium: MOIDA_SHOT_CHROMIUM(off면 찍지 않음), 없으면 흔한 자리. 못 찾으면 null */
  static chromium(env: NodeJS.ProcessEnv = process.env): string | null {
    const named = env.MOIDA_SHOT_CHROMIUM?.trim();
    if (named === 'off') return null;
    if (named) return existsSync(named) ? named : null;
    return ShotBrowser.CANDIDATES.find((path) => existsSync(path)) ?? null;
  }

  /** 러너가 가진 axe-core의 axe.min.js. 없으면 null (접근성은 보지 않는다) */
  static axe(): string | null {
    try {
      return createRequire(__filename).resolve('axe-core/axe.min.js');
    } catch {
      return null;
    }
  }

  /** 러너가 가진 playwright-core의 자리. 없으면 null */
  static async playwright(): Promise<string | null> {
    try {
      return await realpath(IntegrationExec.playwrightCore());
    } catch {
      return null;
    }
  }

  constructor(
    private readonly agent: AgentUser,
    private readonly chromium: string,
    private readonly playwright: string,
  ) {}

  /** 화면마다 두 크기로 열어 outDir에 찍는다. 스크립트가 돌지 못했으면 그 까닭(글) */
  async take(
    pages: readonly ShotPage[],
    outDir: string,
    room: { workDir: string; env(): Record<string, string> },
    signal: AbortSignal,
    /** 이번 화면과 앞 버전(before-)을 견줄까 */
    diff = false,
  ): Promise<ShotTake | string> {
    const job = {
      playwright: this.playwright,
      chromium: this.chromium,
      outDir,
      views: ShotBrowser.VIEWS,
      axe: pages.some((p) => p.axe) ? ShotBrowser.axe() : null,
      pages,
      diff,
    };
    const out = await this.agent.exec(process.execPath, ['-e', SHOT_SCRIPT, JSON.stringify(job)], {
      cwd: room.workDir,
      env: room.env(),
      timeoutMs: ShotBrowser.TIMEOUT_MS * Math.max(1, pages.length),
      signal,
      stdoutMax: ShotBrowser.REPORT_MAX,
    });
    if (!out.ok || out.stdout === null) return `찍기 스크립트가 끝나지 못했어요 (${out.how})`;
    const body = Json.parse(out.stdout.toString('utf8'));
    if (body === null) return '찍기 스크립트의 답을 읽지 못했어요';
    const failed = body.optionalText('failed');
    if (failed !== null) return failed;
    const views = body
      .list('views')
      .map(
        (v) =>
          new ShotView(
            v.text('name'),
            v.text('path'),
            v.texts('errors'),
            v.optionalText('loadError'),
            v.number('text'),
            v.number('media'),
            v.number('overflow'),
            v.texts('wide'),
            v.texts('empty'),
            v.texts('missing'),
            v.optionalText('page') ?? '',
            v.texts('a11y'),
          ),
      );
    const diffs = body
      .list('diffs')
      .map((d) => new ShotDiff(d.text('name'), d.text('path'), d.number('ratio')));
    return new ShotTake(views, diffs);
  }
}
