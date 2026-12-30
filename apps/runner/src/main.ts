import { ContextDesk } from './context-desk';
import { LegacyEnv } from './legacy-env';
import { Redactor, RunLog } from './redactor';
import { Runner, RunnerHalted, TokenRejected } from './runner';
import { ConfigProblem, RunnerConfig } from './runner-config';
import { ServerPairing } from './server-pairing';
import { TokenFeed } from './token-feed';

// 러너 진입점. 사용법은 .env.example, 설계는 docs/객체설계.md 13장.
// 기기 토큰이 있으면 그 토큰으로 돈다. 서버 러너(토큰 없이 연결 값 파일)는 연결 값으로 토큰을 받고,
// 토큰이 거절되면(주인이 끊음, 다른 러너가 다시 연결함) 다시 받아 이어 간다.
async function main(): Promise<void> {
  LegacyEnv.adopt(process.env);
  // Moida 앱 안의 러너 (M2): 앱이 표준 입력으로 바뀌는 기기 토큰을 보낸다
  const feed =
    process.env.MOIDA_RUNNER_TOKEN_STDIN === '1' ? await TokenFeed.read(process.stdin) : null;
  if (process.env.MOIDA_RUNNER_TOKEN_STDIN === '1' && feed === null) return;
  const config = RunnerConfig.fromEnv(
    feed ? { ...process.env, MOIDA_RUNNER_TOKEN: feed.current } : process.env,
  );
  // 지난 세션 붙이기 (F1): 앱이 "context <JSON>" 줄로 부탁하면 빠른 모델이 골라 같은 모양의 줄로 답한다
  if (feed) {
    const desk = ContextDesk.of(config, () => feed.current);
    feed.onContext((body) => void desk.answer(body).then((line) => process.stdout.write(line)));
  }
  const stopper = new AbortController();
  let current: Runner | null = null;
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.on(signal, () => {
      stopper.abort();
      current?.stop();
    });
  const log = new RunLog(new Redactor([config.deviceToken]));
  const pairing = config.pairingFile
    ? new ServerPairing(config.serverUrl, config.pairingFile, log, undefined, config.slot)
    : null;

  while (!stopper.signal.aborted) {
    const token = config.deviceToken ?? (await pairing?.token(stopper.signal)) ?? null;
    if (token === null) return;
    const tokened = config.withToken(token);
    current = new Runner(
      feed
        ? tokened.inApp(
            (path) => feed.folderOk(path),
            (line) => void process.stdout.write(line),
            (session, tool) =>
              feed.forkFiles(session, tool, (line) => void process.stdout.write(line)),
          )
        : tokened,
      feed ? () => feed.current : null,
      feed ? (taskId) => feed.pcFor(taskId) : null,
    );
    try {
      await current.run();
      return;
    } catch (error) {
      if (!(pairing && error instanceof TokenRejected)) throw error;
      log.info(`서버가 토큰을 거절해 다시 연결해요: ${error.message}`);
    }
  }
}

main().catch((error: unknown) => {
  const known = error instanceof ConfigProblem || error instanceof RunnerHalted;
  console.error(known ? error.message : error);
  process.exit(1);
});
