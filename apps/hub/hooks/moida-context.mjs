// Claude Code · Codex의 첫 질문에 지난 세션을 붙이는 훅 (UserPromptSubmit, docs/세션.md 11장). Moida 앱이 ~/.moida/bin에 넣는다.
//
//   node moida-context.mjs <claude_code|codex>
//
// 표준 입력은 도구가 주는 JSON { session_id, transcript_path, cwd, prompt }. 옆 폴더의 share-window.json(앱이 켤 때마다 쓰는
// 주소와 비밀)으로 앱에 묻고, 받은 글을 additionalContext로 찍는다. 앱이 꺼져 있거나 늦거나 실패하면 아무것도 찍지 않고
// 0으로 끝난다: 사용자의 질문을 막지 않는다. Node 내장 모듈만 쓴다.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BUDGET_MS = 12_000;
const PROMPT_MAX = 4_000;

async function readInput() {
  let raw = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) raw += chunk;
  return JSON.parse(raw);
}

async function main() {
  const tool = process.argv[2];
  // 스크립트로 부른 것(claude -p · SDK)에는 붙이지 않는다: 사람이 보고 있지 않고 부를 때마다 늦어진다
  if (process.env.CLAUDE_CODE_ENTRYPOINT?.startsWith('sdk')) return '';
  const input = await readInput();
  // 하위 에이전트의 말은 사람의 질문이 아니다
  if (input.agent_id || typeof input.prompt !== 'string') return '';
  const file = join(dirname(fileURLToPath(import.meta.url)), '..', 'share-window.json');
  const { url, secret } = JSON.parse(readFileSync(file, 'utf8'));
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}\/context$/.test(url)) return '';
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` },
    body: JSON.stringify({
      tool,
      session_id: input.session_id,
      transcript_path: input.transcript_path ?? null,
      cwd: input.cwd ?? null,
      prompt: input.prompt.slice(0, PROMPT_MAX),
    }),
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
