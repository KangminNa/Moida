// 사람이 직접 연 Claude Code · Codex의 상태가 바뀐 것을 앱에 알리는 훅 (docs/허브.md 5p-3). Moida 앱이 ~/.moida/bin에 넣는다.
//
//   node moida-state.mjs <claude_code|codex>
//
// 앱의 창구(direct-window.json)에 무슨 일인지(훅 이름) · 세션 번호 · 폴더 이름 · 방금 고친 파일의 경로(5p-6)만 보낸다. 사람의 말 · AI의 답 · 명령 · 고친 내용 · 도구 이름은 보내지 않는다:
// 허락을 기다리던 도구가 끝났는지 맞춰 보려고 도구 이름을 되돌릴 수 없는 짧은 표시로 바꿔 싣는다.
// 허락 물음에는 답하지 않는다. Codex에서만, 다른 세션과 같은 파일을 고치고 있으면 앱이 준 글을 AI에게 붙인다(5p-6. Claude Code에서는 moida-overlap.mjs가 한다). 앱이 꺼져 있거나 늦으면 바로 끝난다. Node 내장 모듈만 쓴다.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, dirname, join, posix, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';

const BUDGET_MS = 700;
const mark = (secret, ...words) =>
  createHash('sha256')
    .update([secret, ...words].join('\0'))
    .digest('hex')
    .slice(0, 12);

const EDITS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];
const PATCHED = /^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+?)\r?$/gm;
const FILES_MAX = 20;

/** 편집 도구가 방금 고친 파일의 전체 경로. 고친 내용은 보지 않는다 */
function filesOf(input, cwd) {
  if (input.hook_event_name !== 'PostToolUse') return [];
  const given = input.tool_input;
  let paths = [];
  if (EDITS.includes(input.tool_name)) paths = [given?.file_path ?? given?.notebook_path];
  else if (input.tool_name === 'apply_patch') {
    const patch = [given, given?.command, given?.input, given?.patch].flat();
    const text = patch.filter((p) => typeof p === 'string').join('\n');
    paths = [...text.matchAll(PATCHED)].map((m) => m[1]);
  }
  const at = cwd.includes('\\') ? win32 : posix;
  return paths
    .filter((p) => typeof p === 'string' && p !== '')
    .map((p) => at.resolve(cwd, p))
    .filter((p) => p.length <= 1000)
    .slice(0, FILES_MAX);
}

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
  const cwd = typeof input.cwd === 'string' ? input.cwd : '';
  const agent = input.agent_id ?? '';
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` },
    body: JSON.stringify({
      tool: process.argv[2],
      event: input.hook_event_name,
      session: input.session_id,
      folder: (cwd.includes('\\') ? win32.basename(cwd) : basename(cwd)).slice(0, 80),
      // 모으지 않을 폴더인지는 앱이 본다. 전체 경로는 이 컴퓨터의 앱까지만 간다
      cwd: cwd.slice(0, 1000),
      agent: mark(secret, agent),
      act: mark(secret, agent, input.tool_name ?? ''),
      files: cwd ? filesOf(input, cwd) : [],
    }),
    signal: AbortSignal.timeout(BUDGET_MS),
  });
  const { text } = process.argv[2] === 'codex' && res.ok ? await res.json() : {};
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
