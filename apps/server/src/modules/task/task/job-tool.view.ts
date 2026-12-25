import type { ExternalToolRow } from '../task.tables';

// 러너에게 가는 외부 도구 하나 (next_jobs의 tools, 2026-12-05 job.view.ts가 300줄을 넘지 않게 나눔)
/**
 * 러너에게 가는 외부 도구 하나 (2차 7단계): 표의 칸에 일을 빌려 줄 때 푼 머리글(토큰)을 더했다.
 * 봉인한 칸을 푸는 것은 엔티티(`ExternalTool.jobView`)다 (객체설계 4장의 예외: 비밀값을 푸는 읽기)
 */
export class JobToolView {
  constructor(
    private readonly row: Readonly<
      Pick<ExternalToolRow, 'name' | 'title' | 'url' | 'package' | 'args' | 'integrity'>
    >,
    /** 푼 머리글. 머리글이 없는 도구는 빈 객체 */
    private readonly headers: Readonly<Record<string, string>>,
    /** 지시문에 싣는 도구 한 줄씩 ("search — 문서 찾기", 2026-11-15 MCP 1단계). MCP 먼저의 순서를 정할 만큼만 */
    private readonly catalog: readonly string[] = [],
    /** 로컬(stdio) 커넥터면 푼 환경 변수 (검색 S8 (a)). 원격은 null */
    private readonly env: Readonly<Record<string, string>> | null = null,
    /** 일에서 끄는 도구 이름: 지우는 도구 (2026-12-13 원칙 7). 러너가 엔진마다 CLI 설정으로 끈다 */
    private readonly blocked: readonly string[] = [],
    /** 이 서버가 이어 주는 주소인가 (https가 아닌 자기 서버도 러너가 받게) */
    private readonly relay = false,
  ) {}

  /** 사람 컴퓨터의 앱에게 가는 모양: 토큰 대신 이 서버가 이어 주는 주소와 그 일의 작업 토큰 (ConnectorRelayController) */
  relayed(origin: string, runToken: string): JobToolView {
    const row = { ...this.row, url: `${origin}/mcp/x/${this.row.name}` };
    const headers = { Authorization: `Bearer ${runToken}` };
    return new JobToolView(row, headers, this.catalog, null, this.blocked, true);
  }

  toJSON() {
    const r = this.row;
    const local =
      this.env === null
        ? null
        : { package: r.package, args: r.args, env: this.env, integrity: r.integrity };
    return {
      name: r.name,
      title: r.title,
      url: r.url,
      headers: this.headers,
      catalog: this.catalog,
      blocked: this.blocked,
      ...(this.relay ? { relay: true } : {}),
      ...(local ? { local } : {}),
    };
  }
}
