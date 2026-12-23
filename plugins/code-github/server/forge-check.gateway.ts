import { ExternalFailure } from '../../../apps/server/src/plugin-api';
import { ForgeGateway, ForgeRefused, type ForgeSource, type Json } from './forge.gateway';

/** 떨어진 검사 하나 */
export type FailedCheck = {
  readonly name: string;
  readonly output: string;
  /** 검사가 실패로 끝났는가. 취소 · 시간 초과 · 실행하지 못함은 false */
  readonly code: boolean;
  /** 기준 브랜치에서도 떨어지는가 */
  readonly base: boolean;
};

/** GitHub에서 읽은 PR의 지금 */
export type PullFailure = {
  readonly open: boolean;
  readonly headSha: string;
  /** 아직 도는 검사가 있다 */
  readonly pending: boolean;
  readonly checks: readonly FailedCheck[];
};

type Found = { name: string; state: string; run: Json | null; said: string };

// 떨어진 검사의 이름과 출력 (O6a 2026-12-23, docs/허브.md 5w). 출력은 Actions 로그의 끝 → 주석(annotations) → 요약 차례로 읽는다:
// 로그는 토큰에 Actions 읽기 권한이 있어야 보여 없으면 다음 것으로 내려간다
export class ForgeCheckGateway extends ForgeGateway {
  /** 출력을 읽는 검사 수와 검사 하나의 글자 수 */
  private static readonly READ = 3;
  private static readonly OUTPUT = 6000;
  /** 로그는 끝의 이만큼만 다듬는다 */
  private static readonly RAW = 400_000;
  private static readonly PASS = ['success', 'neutral', 'skipped'];
  // biome-ignore lint/suspicious/noControlCharactersInRegex: 터미널 색 글자를 뺀다
  private static readonly ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: 줄바꿈 · 탭 말고는 DB가 받지 않는 것이 있다
  private static readonly CONTROL = /[\x00-\x08\x0b-\x1f\x7f]/g;
  private static readonly TIME = /^\ufeff?\d{4}-\d\d-\d\dT[\d:.]+Z /gm;

  static async of(source: ForgeSource, spaceId: string): Promise<ForgeCheckGateway | null> {
    const token = await source.token(spaceId);
    return token ? new ForgeCheckGateway(source.apiUrl, token) : null;
  }

  async failure(repoUrl: string, number: number, sha: string, base: string): Promise<PullFailure> {
    const repo = this.repoPath(repoUrl);
    const pull = (await this.request('GET', `${repo}/pulls/${number}`)) as Json;
    const headSha = String((pull.head as Json | undefined)?.sha ?? '');
    const now = { open: pull.state === 'open', headSha };
    if (!now.open || headSha !== sha) return { ...now, pending: false, checks: [] };
    const found = await this.checksOf(repo, sha);
    if (found.some((c) => c.state === 'pending')) return { ...now, pending: true, checks: [] };
    const failed = found.filter((c) => c.state !== 'pass');
    if (failed.length === 0) return { ...now, pending: false, checks: [] };
    const broken = new Set(
      (await this.checksOf(repo, encodeURIComponent(base)))
        .filter((c) => c.state === 'failure')
        .map((c) => c.name),
    );
    const checks: FailedCheck[] = [];
    let read = 0;
    for (const check of failed) {
      const about = {
        name: check.name.slice(0, 200) || 'CI',
        code: check.state === 'failure',
        base: broken.has(check.name),
      };
      const wanted = about.code && !about.base && read < ForgeCheckGateway.READ;
      if (wanted) read += 1;
      checks.push({ ...about, output: wanted ? await this.outputOf(repo, check) : '' });
    }
    return { ...now, pending: false, checks };
  }

  private async checksOf(repo: string, ref: string): Promise<Found[]> {
    const runs = (await this.request(
      'GET',
      `${repo}/commits/${ref}/check-runs?per_page=100`,
    )) as Json;
    const combined = (await this.request('GET', `${repo}/commits/${ref}/status`)) as Json;
    return [
      ...((runs.check_runs as Json[] | undefined) ?? []).map((run) => {
        const ended = String(run.conclusion);
        const state =
          run.status !== 'completed'
            ? 'pending'
            : ForgeCheckGateway.PASS.includes(ended)
              ? 'pass'
              : ended;
        return { name: String(run.name ?? ''), state, run, said: '' };
      }),
      ...((combined.statuses as Json[] | undefined) ?? []).map((s) => ({
        name: String(s.context ?? ''),
        state: s.state === 'success' ? 'pass' : String(s.state),
        run: null,
        said: String(s.description ?? ''),
      })),
    ];
  }

  private async outputOf(repo: string, { run, said }: Found): Promise<string> {
    if (!run) return ForgeCheckGateway.clean(said);
    const job = /\/actions\/runs\/\d+\/job\/(\d+)/.exec(String(run.details_url ?? ''))?.[1];
    if (job) {
      const log = await this.optional(() =>
        this.send('GET', `${repo}/actions/jobs/${job}/logs`, undefined, '*/*'),
      );
      if (log) return ForgeCheckGateway.tail(log);
    }
    const notes = await this.optional(() =>
      this.request('GET', `${repo}/check-runs/${run.id}/annotations?per_page=50`),
    );
    const lines = (Array.isArray(notes) ? (notes as Json[]) : [])
      .filter((n) => n.annotation_level === 'failure')
      .map((n) => `${n.path}:${n.start_line} ${n.message}`);
    const output = (run.output ?? {}) as Json;
    return ForgeCheckGateway.clean(
      [output.title, output.summary, ...lines, output.text].filter(Boolean).join('\n'),
    );
  }

  /** 권한이 없거나 지워졌거나 닿지 못하면 다음 것을 읽는다 */
  private async optional<T>(read: () => Promise<T>): Promise<T | null> {
    try {
      return await read();
    } catch (error) {
      if (error instanceof ForgeRefused || error instanceof ExternalFailure) return null;
      throw error;
    }
  }

  /** 마지막 오류 줄까지의 끝부분: 그 뒤는 뒷정리 단계의 출력이다 */
  private static tail(log: string): string {
    const mark = log.lastIndexOf('##[error]');
    const line = mark < 0 ? -1 : log.indexOf('\n', mark);
    const until = line < 0 ? log.length : line;
    return ForgeCheckGateway.clean(log.slice(Math.max(0, until - ForgeCheckGateway.RAW), until));
  }

  private static clean(text: string): string {
    return (
      text
        .replace(ForgeCheckGateway.TIME, '')
        .replace(ForgeCheckGateway.ANSI, '')
        .replace(ForgeCheckGateway.CONTROL, '')
        .trim()
        .slice(-ForgeCheckGateway.OUTPUT)
        // 가운데서 잘린 글자
        .replace(/^[\udc00-\udfff]/, '')
    );
  }
}
