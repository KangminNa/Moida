import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

// 내 컴퓨터 러너의 연결 값 (moida connect --runner가 쓰는 ~/.moida/runner.env, 2026-12-12).
// 브라우저에서 승인한 러너 기기 토큰과 블로그 주소가 들어 있다. 이미 정한 환경 변수(.env · 셸)가 먼저고, 빈 칸만 채운다.
// 파일이 없으면 아무것도 하지 않는다 (서버 러너 · 코드 러너 칸 · .env로 도는 러너).
// MOIDA_HOME으로 ~/.moida 자리를 바꾼다 (시험)
// biome-ignore lint/complexity/noStaticOnlyClass: 시작할 때 한 번 하는 읽기 한 곳
export class RunnerHome {
  static readonly FILE = 'runner.env';

  /** 채운 이름들. env를 바꾼다 */
  static adopt(env: Record<string, string | undefined> = process.env): string[] {
    const dir = env.MOIDA_HOME?.trim() || join(homedir(), '.moida');
    let text: string;
    try {
      text = readFileSync(join(dir, RunnerHome.FILE), 'utf8');
    } catch {
      return [];
    }
    const filled: string[] = [];
    for (const [name, value] of Object.entries(parseEnv(text))) {
      if (env[name]?.trim()) continue;
      env[name] = value;
      filled.push(name);
    }
    return filled;
  }
}
