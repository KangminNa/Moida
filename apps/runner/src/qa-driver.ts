import type { AgentUser } from './agent-user';
import { Json } from './json';
import type { QaFeature } from './qa-features';
import { QaOutside } from './qa-outside';
import { QA_SCRIPT } from './qa-script';

/** 기능 하나를 눌러 본 결과 */
export class QaRun {
  constructor(
    readonly id: string,
    /** passed · failed · untested(함수를 돌리지 못했거나 관리자 기능) */
    readonly result: 'passed' | 'failed' | 'untested',
    readonly detail: string,
    /** 테스트용 응답으로 대신한 바깥 연동 ("outbound api.x.com" · "모듈 email.subscribe" · "지도") */
    readonly stubbed: readonly string[] = [],
  ) {}
}

// 앱 QA의 드라이버 (2026-11-29, docs/스토어.md 16장). Playwright로 칸의 Chromium을 띄워 기능마다 순서대로 누른다 (QA_SCRIPT).
// AI가 만든 화면과 함수를 여는 것이라 agent로 돈다 (ShotBrowser와 같다). QA 사이트(127.0.0.1) 밖으로 나가는 요청은 막는다.
// 화면의 moida.fn은 가로채 그 앱의 functions/ 코드를 Deno로 돌린다 (함수 칸의 run.js · sdk.js 그대로, 서버 대신 QA 사이트).
// 관리자의 일(콘솔의 넣기 · 지우기 · 시험 호출)과 스케줄 · 웹훅 · 표 이벤트 계기도 서버와 같은 규칙으로 돌린다.
// Deno가 없으면 함수가 든 기능은 untested. 쓰기 · 거절 · 바깥 연동은 QA 사이트의 기록으로 확인한다
export class QaDriver {
  private static readonly TIMEOUT_MS = 180_000;
  private static readonly REPORT_MAX = 256 * 1024;

  constructor(
    private readonly agent: AgentUser,
    private readonly chromium: string,
    private readonly playwright: string,
    private readonly deno: string | null,
  ) {}

  async run(
    origin: string,
    key: string,
    features: readonly QaFeature[],
    outDir: string,
    room: { workDir: string; env(): Record<string, string> },
    signal: AbortSignal,
  ): Promise<readonly QaRun[] | string> {
    const job = {
      playwright: this.playwright,
      chromium: this.chromium,
      deno: this.deno,
      origin,
      key,
      outDir,
      features: features.map((f) => ({
        id: f.id,
        who: f.who,
        path: f.path,
        steps: f.steps,
        responses: f.responses,
      })),
    };
    const out = await this.agent.exec(process.execPath, ['-e', QA_SCRIPT, JSON.stringify(job)], {
      cwd: room.workDir,
      env: room.env(),
      timeoutMs: QaDriver.TIMEOUT_MS,
      signal,
      stdoutMax: QaDriver.REPORT_MAX,
    });
    if (!out.ok || out.stdout === null) return `QA 스크립트가 끝나지 못했어요 (${out.how})`;
    const body = Json.parse(out.stdout.toString('utf8'));
    if (body === null) return 'QA 스크립트의 답을 읽지 못했어요';
    const failed = body.optionalText('failed');
    if (failed !== null) return failed;
    return body.list('features').map((f) => {
      const result = f.text('result');
      const stubs = f.list('stubs').map((s) => ({
        kind: s.text('kind'),
        name: s.text('name'),
        ok: s.flag('ok'),
      }));
      return new QaRun(
        f.text('id'),
        result === 'passed' || result === 'untested' ? result : 'failed',
        f.optionalText('detail') ?? '',
        QaOutside.labels(stubs),
      );
    });
  }
}
