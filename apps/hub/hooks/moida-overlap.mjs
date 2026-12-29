// 다른 세션이 같은 파일을 고치고 있다는 것을 Claude Code에게 알리는 훅 (docs/허브.md 5p-6). Moida 앱이 ~/.moida/bin에 넣는다.
//
//   node moida-overlap.mjs claude_code
//
// 사람이 말할 때와 파일을 읽거나 고친 뒤에만 돈다. 앱의 창구(direct-window.json)에 세션 번호와 하위 에이전트 번호만 보내고,
// 앱이 준 글이 있으면 붙인다. 막지 않는다: 앱이 꺼져 있거나 늦으면 아무것도 찍지 않고 끝난다. Node 내장 모듈만 쓴다.
// Codex는 상태를 알리는 훅(moida-state.mjs)이 이 일도 한다
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BUDGET_MS = 700;

async function readInput() {
  let raw = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) raw += chunk;
  return JSON.parse(raw);
}

async function main() {
  // Moda가 띄운 도구와 스크립트로 부른 것(claude -p · SDK)은 사람이 연 세션이 아니다
  if (process.env.MOIDA_BY_MODA || process.env.CLAUDE_CODE_ENTRYPOINT?.startsWith('sdk')) return;
  const file = join(dirname(fileURLToPath(import.meta.url)), '..', 'direct-window.json');
  const { url, secret } = JSON.parse(readFileSync(file, 'utf8'));
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}\/state$/.test(url)) return;
  const input = await readInput();
  const res = await fetch(new URL('/overlap', url), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` },
    body: JSON.stringify({ session: input.session_id, agent: input.agent_id ?? '' }),
    signal: AbortSignal.timeout(BUDGET_MS),
  });
  const { text } = res.ok ? await res.json() : {};
  if (typeof text !== 'string' || !text) return;
  const said = { hookEventName: input.hook_event_name, additionalContext: text };
  await new Promise((done) =>
    process.stdout.write(JSON.stringify({ hookSpecificOutput: said }), done),
  );
}

setTimeout(() => process.exit(0), BUDGET_MS + 300).unref();
main()
  .catch(() => {})
  .then(() => process.exit(0));
