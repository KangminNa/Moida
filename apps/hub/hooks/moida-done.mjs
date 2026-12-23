// Moda에게 맡긴 일의 소식을 사람의 다음 말에 한 번 붙이는 훅 (UserPromptSubmit, A2, docs/허브.md 5v). Moida 앱이 ~/.moida/bin에 넣는다.
//
//   node moida-done.mjs <claude_code|codex>
//
// 앱의 창구(moda-window.json)에 이 도구와 폴더만 보낸다. 사람의 말은 보내지 않는다. 앱이 꺼져 있거나 늦으면
// 아무것도 찍지 않고 0으로 끝난다: 말할 때마다 도니 2초를 넘기지 않는다. Node 내장 모듈만 쓴다.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BUDGET_MS = 2_000;

async function readInput() {
  let raw = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) raw += chunk;
  return JSON.parse(raw);
}

async function main() {
  // 사람이 보고 있지 않은 것(claude -p · SDK · Moda가 띄운 도구)에 붙이면 소식이 사라진다
  if (process.env.MOIDA_BY_MODA || process.env.CLAUDE_CODE_ENTRYPOINT?.startsWith('sdk')) return '';
  const input = await readInput();
  if (input.agent_id) return '';
  const file = join(dirname(fileURLToPath(import.meta.url)), '..', 'moda-window.json');
  const { url, secret } = JSON.parse(readFileSync(file, 'utf8'));
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}\/moda$/.test(url)) return '';
  const res = await fetch(new URL('/done', url), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` },
    body: JSON.stringify({ tool: process.argv[2], cwd: input.cwd ?? null }),
    signal: AbortSignal.timeout(BUDGET_MS),
  });
  if (!res.ok) return '';
  const { text } = await res.json();
  return typeof text === 'string' ? text : '';
}

setTimeout(() => process.exit(0), BUDGET_MS + 500).unref();
main()
  .catch(() => '')
  .then((text) => {
    if (!text) process.exit(0);
    const hookSpecificOutput = { hookEventName: 'UserPromptSubmit', additionalContext: text };
    process.stdout.write(JSON.stringify({ hookSpecificOutput }), () => process.exit(0));
  });
