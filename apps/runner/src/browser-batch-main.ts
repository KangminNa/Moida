import { spawn } from 'node:child_process';
import { BrowserBatchProxy } from './browser-batch-proxy';

// AI CLI가 띄우는 브라우저 MCP의 입구 (BrowserMcp.args): 받은 인자로 Playwright MCP를 자식으로 띄우고 그 사이를 중계한다.
// AI CLI가 끝나 입력이 닫히거나 신호로 끄면 자식도 끝낸다
const [cli, ...rest] = process.argv.slice(2);
if (cli === undefined) {
  process.stderr.write('Playwright MCP 경로가 없어요\n');
  process.exit(2);
}
const child = spawn(process.execPath, [cli, ...rest], { stdio: ['pipe', 'pipe', 'inherit'] });
new BrowserBatchProxy(process.stdin, process.stdout, child.stdout, child.stdin).start();
process.stdin.on('end', () => child.stdin.end());
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => child.kill(signal));
child.on('exit', (code, signal) => process.exit(code ?? (signal === null ? 0 : 1)));
