import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { BaseGateway } from '../../platform';

// 켜진 원격 MCP의 호스트를 서버 러너의 나가는 프록시(browser-egress)가 읽는 파일에 쓴다 (2026-12-12 MCP 자동 허용).
// 파일은 일꾼과 프록시만 붙는 볼륨에 있고(MOIDA_EGRESS_HOSTS_FILE), 프록시는 30초마다 다시 읽어 고정 목록(egress/browser-allow.txt)에 더한다.
// 설정이 없으면(서버 브라우저를 두지 않는 배포, 테스트) 쓰지 않는다. 바뀌었을 때만 쓰고, 다른 이름으로 먼저 써서 프록시가 반쯤 쓴 파일을 읽지 않게 한다.
export class EgressHostsGateway extends BaseGateway {
  protected readonly name = 'MCP 허용 목록';
  /** 프록시 컨테이너는 다른 사용자로 돌아 읽기만 허락한다 */
  private static readonly MODE = 0o644;
  private last: string | null = null;

  constructor(private readonly file: string | null) {
    super();
  }

  /** 썼으면 true (설정이 없거나 그대로면 false) */
  async publish(hosts: readonly string[]): Promise<boolean> {
    const file = this.file;
    if (file === null) return false;
    const text = EgressHostsGateway.textOf(hosts);
    if (text === this.last) return false;
    await this.call(async () => {
      await mkdir(dirname(file), { recursive: true });
      const temp = join(dirname(file), `.hosts-${process.pid}`);
      await writeFile(temp, text, { mode: EgressHostsGateway.MODE });
      await rename(temp, file);
    });
    this.last = text;
    return true;
  }

  /** 한 줄에 호스트 하나 (프록시의 허용 목록 모양, 머리 주석 없음) */
  static textOf(hosts: readonly string[]): string {
    return hosts.map((h) => `${h}\n`).join('');
  }
}
