import { readFileSync } from 'node:fs';
import { AllowList, AllowListProblem } from './allow-list';
import { EgressProxy } from './egress-proxy';

// 나가는 프록시 진입점 (docs/코드작업.md). 허용 목록 파일의 호스트로만 CONNECT 프록시를 띄운다 (코드 러너 칸 · 서버 러너):
//   EGRESS_ALLOW_FILE  허용 목록 파일 (기본 /etc/moida/allow.txt, compose가 읽기 전용으로 붙인다)
//   EGRESS_EXTRA_FILE  더하는 목록 (선택, 서버 러너의 browser-egress만): 서버가 쓰는 켜진 원격 MCP의 호스트 (2026-12-12 MCP 자동 허용).
//                      30초마다 다시 읽는다. 파일이 없으면 더하지 않고, 틀리면 마지막으로 읽은 목록을 그대로 쓴다
//   EGRESS_PORT        듣는 포트 (기본 3128)
// 허용 목록이 틀리면 시작하지 않는다. 고정 목록을 바꾸면 다시 시작한다.
// 앱 함수의 outbound 규칙(EGRESS_MODE=app, fn-egress)은 2026-12-05 S9에 앱 함수와 함께 없앴다
const RELOAD_MS = 30_000;

async function main(): Promise<void> {
  const port = Number(process.env.EGRESS_PORT ?? 3128);
  const file = process.env.EGRESS_ALLOW_FILE ?? '/etc/moida/allow.txt';
  const extraFile = process.env.EGRESS_EXTRA_FILE?.trim() || null;
  const base = AllowList.parse(readFileSync(file, 'utf8'));
  const proxy = new EgressProxy(base, (line) => console.log(line));
  const address = await proxy.listen(port);
  console.log(`나가는 프록시를 시작했어요: :${address.port}, 허용 규칙 ${base.size}개 (${file})`);
  let timer: NodeJS.Timeout | null = null;
  if (extraFile !== null) {
    let shown = '';
    const reload = (): void => {
      const text = readExtra(extraFile);
      if (text === null || text === shown) return;
      try {
        const extra = AllowList.parse(text);
        proxy.use(base.merge(extra));
        console.log(`더하는 목록을 읽었어요: ${extra.size}개 (${extraFile})`);
      } catch (error) {
        console.error(
          `더하는 목록이 틀려 그대로 둬요: ${error instanceof Error ? error.message : error}`,
        );
      }
      shown = text;
    };
    reload();
    timer = setInterval(reload, RELOAD_MS);
    timer.unref();
  }
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.once(signal, () => {
      if (timer) clearInterval(timer);
      void proxy.close().then(() => process.exit(0));
    });
}

/** 더하는 목록의 글. 파일이 아직 없으면 빈 글 (서버가 쓰기 전), 그 밖에 못 읽으면 null(그대로 둔다) */
function readExtra(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    console.error(`더하는 목록을 못 읽었어요: ${error instanceof Error ? error.message : error}`);
    return null;
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof AllowListProblem ? `허용 목록이 틀려요: ${error.message}` : error);
  process.exit(1);
});
