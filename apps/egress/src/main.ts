import { readFileSync } from 'node:fs';
import { AllowList, AllowListProblem } from './allow-list';
import { AppOutbound } from './app-outbound';
import { EgressProxy, type HostRule } from './egress-proxy';

// 나가는 프록시 진입점 (docs/코드작업.md · docs/앱함수.md 5장). 규칙 둘 중 하나로 CONNECT 프록시를 띄운다:
//   EGRESS_MODE=allow-list (기본)  허용 목록 파일의 호스트로만 (코드 러너 칸)
//     EGRESS_ALLOW_FILE  허용 목록 파일 (기본 /etc/moida/allow.txt, compose가 읽기 전용으로 붙인다)
//   EGRESS_MODE=app                 앱 함수 칸: Proxy-Authorization의 앱 id · 호출 토큰을 서버에 물어 그 앱의 outbound로만
//     EGRESS_CHECK_URL   서버의 확인 주소 (기본 http://moida-server:4000/api/fn/egress)
//   EGRESS_PORT        듣는 포트 (기본 3128)
// 허용 목록이 틀리면 시작하지 않는다. 목록을 바꾸면 다시 시작한다.
function ruleOf(env: NodeJS.ProcessEnv): [HostRule, string] {
  if (env.EGRESS_MODE === 'app') {
    const check = new URL(env.EGRESS_CHECK_URL ?? 'http://moida-server:4000/api/fn/egress');
    const rule = new AppOutbound(async (app, token) => {
      const res = await fetch(check, {
        headers: { authorization: `Bearer ${token}`, 'x-moida-fn-app': app },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return null;
      const body = (await res.json()) as { outbound?: unknown };
      return Array.isArray(body.outbound) ? body.outbound.map(String) : null;
    });
    return [rule, `앱 함수의 outbound (${check.host}에 확인)`];
  }
  const file = env.EGRESS_ALLOW_FILE ?? '/etc/moida/allow.txt';
  const allow = AllowList.parse(readFileSync(file, 'utf8'));
  return [allow, `허용 규칙 ${allow.size}개 (${file})`];
}

async function main(): Promise<void> {
  const port = Number(process.env.EGRESS_PORT ?? 3128);
  const [rule, described] = ruleOf(process.env);
  const proxy = new EgressProxy(rule, (line) => console.log(line));
  const address = await proxy.listen(port);
  console.log(`나가는 프록시를 시작했어요: :${address.port}, ${described}`);
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.once(signal, () => {
      void proxy.close().then(() => process.exit(0));
    });
}

main().catch((error: unknown) => {
  console.error(error instanceof AllowListProblem ? `허용 목록이 틀려요: ${error.message}` : error);
  process.exit(1);
});
