#!/usr/bin/env node
// 테스트용 가짜 Claude CLI. claude -p --output-format stream-json이 내는 줄을 그대로 흉내 낸다.
// 러너는 AI CLI에게 환경 변수를 거의 넘기지 않으므로, 무엇을 할지는 지시문 안의 표시로 정한다.
//   [fake:spy=<파일>]   받은 인자·환경·폴더를 파일에 적는다 (작업 폴더의 photos/에 받은 사진의 이름 · sha256도)
//   [fake:hang]         끝나지 않는다
//   [fake:stubborn]     끝나지 않고 SIGTERM도 듣지 않는다
//   [fake:fail]         오류를 내고 코드 3으로 끝난다
//   [fake:error-result] 코드 0으로 끝나지만 결과가 실패다
//   [fake:approval]     작업 토큰으로 결재를 올린다 (MCP 설정 파일을 읽어서)
//   [fake:delegate]     지시문의 "내 팀"에게 하위 작업을 하나씩 맡기고 끝난다. 결과를 받아 깨어난 실행은 맡기지 않고 끝낸다
//   [fake:stray]        허락하지 않은 MCP 서버가 붙은 것처럼 보인다
//   [fake:edit=<경로>]  작업 폴더의 그 경로에 파일을 쓴다 (코드 작업. 여러 번 쓸 수 있다)
//   [fake:fix=<경로>]   검사에 떨어져 다시 맡긴 실행(지시문 틀 check-fix)에서만 작업 폴더의 그 경로에 파일을 쓴다
//   [fake:runs=<파일>]  뜰 때마다 그 파일에 한 줄을 더한다 (일 하나에 몇 번 떴는지)
//   [fake:fix-hang]     검사에 떨어져 다시 맡긴 실행에서만 끝나지 않는다
//   [fake:html-out]     결과물 폴더에 화면(시안.html)을 둔다. 칸이 없는 일이면 러너가 찍지 못해 "결과 화면" 검사에 떨어진다
//   [fake:make]         만들기 작업: "# 재료"의 파일 폴더와 위키(get_wiki)를 읽어 결과물 폴더에 발표.pptx를 둔다
//   [fake:app]          앱 코드 일: "# 고칠 앱"의 폴더에서 index.html을 읽어 한 줄을 더해 결과물 폴더에 낸다 (바뀐 파일만, design.md도)
//   [fake:app-broken]   앱 코드 일: 앱 밖을 가리키는 / 주소가 든 list.html도 낸다 (앱 코드 규칙 오류). [fake:app-fix]가 있으면 다시 맡긴 실행에서 상대 주소로 고쳐 낸다
//   [fake:app-qa]       앱 코드 일 (앱 QA, 2026-11-29): 표 · 함수를 선언한 앱을 app.zip 하나로 낸다 (qa/features.json · functions/ 포함).
//                       처음 실행은 화면이 관리자 전용 표 points에 바로 쓰고 icon.svg를 빼먹는다 (앱 QA 오류 둘).
//                       [fake:app-qa-fix]가 있으면 다시 맡긴 실행에서 함수(spend)로 쓰고 icon.svg를 removed에 적는다
//   [fake:browse]       브라우저 작업의 AI처럼: playwright 설정의 CDP 주소로 지시문의 시작 주소를 새 탭으로 열고, 로그인 화면이면
//                       browser-stop.json에 login을, 아니면 제목 칸을 채우고 단계 화면 하나를 --output-dir에 두고 final_click을 쓴다
//   [fake:browse-run-frame] (2026-11-30) 편집기가 iframe 안인 사이트: 위의 '발행'(설정 층)은 누르고 층 안의 '확인 발행'에서 frame과 함께 stop()
//   [fake:login-form]   (browse와 함께) 로그인 화면이면 login에 로그인 칸(아이디 · 비밀번호 · 로그인 단추)을 함께 적는다
//   [fake:memo=<글>]    인수인계 메모 파일(MOIDA_MEMO_FILE)에 그 글을 쓴다 (작업 세션, 2026-11-17)
//   [fake:deliver=<값>] 대표의 회차(O-3): 지시문이 받을 것을 정하라고 하면 set_deliver로 그 값을 정한다 (정해진 회차면 부르지 않는다)
//   [fake:automate=<제목>] 대표의 회차(O-3): 받을 것을 setting으로 정하고 이 대화로 보내는 매일 08:00 자동화를 제안한다
// --no-session-persistence가 없으면 세션 파일을 설정 폴더의 projects/<작업 폴더>/<세션 id>.jsonl에 남기고,
// --resume <id>면 그 세션 id를 이어 쓴다 (CLI 세션 재개)
//   [fake:split=<경로>,<경로>…] 코드 작업의 팀장처럼: "내 팀"의 첫 팀원에게 경로마다 code 하위 작업을 맡기고 끝난다
//                       (하위 작업은 그 경로 아래 x.ts를 고친다). 결과를 받아 깨어난 실행은 맡기지 않고 끝낸다
// 연결 확인(MCP 설정 없음)은 ok라고 답한다. 토큰에 wrong이 들어 있으면 로그인 실패처럼 끝난다
// setup-token은 웹 로그인이다: 터미널이어야 뜨고, 주소를 보이고, 붙여 넣은 코드로 토큰을 그린다.
//   코드에 wrong이 있으면 실패. 코드와 Enter가 한 덩어리로 오면 Ink처럼 붙여 넣기로 보고 제출하지 않는다
import { createHash, randomUUID } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { crc32 } from 'node:zlib';

// 러너가 시작할 때 버전을 묻는다 (실행 기록의 cli_version)
if (process.argv[2] === '--version') {
  process.stdout.write('2.1.302 (Claude Code)\n');
  process.exit(0);
}
if (process.argv[2] === 'setup-token') await setupToken();

/** claude setup-token의 화면 (색, 하이퍼링크). 화면의 문구는 실제 CLI의 것 */
async function setupToken() {
  const esc = '\x1b';
  const leaks = [
    'CLAUDE_CODE_OAUTH_TOKEN',
    'ANTHROPIC_API_KEY',
    'MOIDA_RUNNER_TOKEN',
    'DATABASE_URL',
  ];
  const config = process.env.CLAUDE_CONFIG_DIR;
  if (!process.stdin.isTTY) {
    process.stderr.write('Error: Raw mode is not supported on the current process.stdin\n');
    process.exit(1);
  }
  const broken =
    leaks.some((name) => process.env[name]) ||
    !config ||
    readdirSync(config).length > 0 ||
    process.env.BROWSER !== 'true' ||
    process.stdout.columns < 500;
  if (broken) {
    process.stdout.write('fake: 격리가 깨졌다\n');
    process.exit(9);
  }
  const url =
    'https://claude.ai/oauth/authorize?code=true&client_id=fake&response_type=code&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback&scope=user%3Ainference&code_challenge=fake&code_challenge_method=S256&state=fake';
  process.stdout.write(
    `${esc}[36mBrowser didn't open? Use the url below to sign in (c to copy)${esc}[39m\n\n` +
      `${esc}]8;;${url}\x07${url}${esc}]8;;\x07\n\nPaste code here if prompted > `,
  );
  process.stdin.setRawMode(true);
  process.stdin.setEncoding('utf8');
  let code = '';
  for await (const chunk of process.stdin) {
    if (chunk === '\r') break;
    code += chunk.replaceAll('\r', '');
    process.stdout.write(chunk.replaceAll('\r', ''));
  }
  process.stdout.write('\n');
  if (code.includes('wrong')) {
    process.stdout.write('OAuth error: Invalid code\n');
    process.exit(1);
  }
  const token = `sk-ant-oat01-fake_${code.replace(/[^A-Za-z0-9_-]/g, '_')}`;
  process.stdout.write(
    `${esc}[32m✓ Long-lived authentication token created successfully!${esc}[39m\n\n` +
      `Your OAuth token (valid for 1 year):\n\n${token}\n\n` +
      "Store this token securely. You won't be able to see it again.\n\n" +
      'Use this token by setting: export CLAUDE_CODE_OAUTH_TOKEN=<token>\n',
  );
  process.exit(0);
}

const prompt = await new Promise((resolve) => {
  let text = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    text += chunk;
  });
  process.stdin.on('end', () => resolve(text));
});

const has = (name) => prompt.includes(`[fake:${name}]`);
const resumeAt = process.argv.indexOf('--resume');
const session_id = resumeAt > 0 ? process.argv[resumeAt + 1] : randomUUID();
const say = (line) => process.stdout.write(`${JSON.stringify({ ...line, session_id })}\n`);
const assistant = (id, usage, ...content) =>
  say({
    type: 'assistant',
    parent_tool_use_id: null,
    message: { id, type: 'message', role: 'assistant', model: 'fake', content, usage },
  });
const toolResult = (tool_use_id, content, is_error = false) =>
  say({
    type: 'user',
    parent_tool_use_id: null,
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id, content, is_error }] },
  });
const forever = () => new Promise(() => setInterval(() => {}, 1000));

// 연결 확인은 MCP 설정 없이 뜬다. 지시문이 서버의 고정된 글이라 표시를 넣을 수 없어서 토큰으로 정한다
if (!process.argv.includes('--mcp-config')) {
  const token = process.env.CLAUDE_CODE_OAUTH_TOKEN ?? '';
  say({
    type: 'system',
    subtype: 'init',
    cwd: process.cwd(),
    model: 'fake',
    apiKeySource: 'none',
    tools: [],
    mcp_servers: [],
  });
  if (token.includes('wrong')) {
    say({ type: 'result', subtype: 'success', is_error: true, result: `틀린 토큰 ${token}` });
    process.exit(1);
  }
  assistant('msg_1', { input_tokens: 5, output_tokens: 1 }, { type: 'text', text: 'ok' });
  say({ type: 'result', subtype: 'success', is_error: false, result: 'ok' });
  process.exit(0);
}

const mcpConfigPath = process.argv[process.argv.indexOf('--mcp-config') + 1];
const mcpServers = JSON.parse(readFileSync(mcpConfigPath, 'utf8')).mcpServers;
const moida = mcpServers.moida;

const spy = /\[fake:spy=([^\]]+)\]/.exec(prompt)?.[1];
if (spy) {
  writeFileSync(
    spy,
    JSON.stringify({
      pid: process.pid,
      argv: process.argv.slice(2),
      env: process.env,
      cwd: process.cwd(),
      cwdEntries: readdirSync(process.cwd()),
      photos: existsSync('photos')
        ? readdirSync('photos').map((name) => ({
            name,
            sha256: createHash('sha256')
              .update(readFileSync(join('photos', name)))
              .digest('hex'),
          }))
        : [],
      configEntries: readdirSync(process.env.CLAUDE_CONFIG_DIR),
      mcpConfigPath,
      mcpConfigMode: statSync(mcpConfigPath).mode & 0o777,
      mcpUrl: moida.url,
      runToken: moida.headers.Authorization.replace('Bearer ', ''),
      mcpServers: Object.fromEntries(
        Object.entries(mcpServers).filter(([name]) => name !== 'moida'),
      ),
      prompt,
    }),
  );
}

if (!process.argv.includes('--no-session-persistence')) {
  const project = join(
    process.env.CLAUDE_CONFIG_DIR,
    'projects',
    process.cwd().replaceAll('/', '-'),
  );
  mkdirSync(project, { recursive: true });
  appendFileSync(
    join(project, `${session_id}.jsonl`),
    `${JSON.stringify({ prompt: prompt.length })}\n`,
  );
}
const memo = /\[fake:memo=([^\]]+)\]/.exec(prompt)?.[1];
if (memo && process.env.MOIDA_MEMO_FILE) writeFileSync(process.env.MOIDA_MEMO_FILE, memo);

const runs = /\[fake:runs=([^\]]+)\]/.exec(prompt)?.[1];
if (runs) appendFileSync(runs, `${process.pid}\n`);

// 코드 작업: 셸이 있는 AI처럼 작업 폴더(저장소 사본)의 파일을 고친다. 검사에 떨어져 다시 맡긴 실행이면 fix도
const fixing = prompt.includes('# 검사에 떨어졌어요');
const edits = [...prompt.matchAll(/\[fake:edit=([^\]]+)\]/g)].map((m) => m[1]);
if (fixing) edits.push(...[...prompt.matchAll(/\[fake:fix=([^\]]+)\]/g)].map((m) => m[1]));
for (const path of edits) {
  const file = join(process.cwd(), path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `고친 내용 ${path}\n`);
}

// 실제 실행에서 받은 줄 그대로 (2026-11-01). 초기화 시각만 지금 기준으로 둔다: 고정하면 시각이 지난 뒤 테스트가 깨진다
const inHours = (hours) => Math.floor(Date.now() / 1000) + hours * 3600;
const rateLimit = () =>
  say({
    type: 'rate_limit_event',
    rate_limit_info: {
      status: 'allowed',
      resetsAt: inHours(3),
      rateLimitType: 'five_hour',
      overageStatus: 'rejected',
      overageDisabledReason: 'org_level_disabled',
      isUsingOverage: false,
      unifiedWindows: {
        five_hour: { utilization: 0.72, resetsAt: inHours(3) },
        seven_day: { utilization: 0.19, resetsAt: inHours(100) },
      },
    },
  });

// 진짜 CLI처럼 설정 파일에 적힌 서버를 모두 알린다 (브라우저 작업이면 playwright도)
const servers = Object.keys(mcpServers).map((name) => ({ name, status: 'connected' }));
if (has('stray')) servers.push({ name: 'claude.ai Gmail', status: 'connected' });
say({
  type: 'system',
  subtype: 'init',
  cwd: process.cwd(),
  model: 'fake',
  permissionMode: 'acceptEdits',
  apiKeySource: 'none',
  tools: ['Read', 'Write', 'Edit', 'mcp__moida__request_approval'],
  mcp_servers: servers,
});
if (has('stray')) await forever();

// 메시지 하나가 블록마다 한 줄씩 나온다. usage는 같은 값이 반복된다
const first = {
  input_tokens: 100,
  cache_creation_input_tokens: 10,
  cache_read_input_tokens: 500,
  output_tokens: 20,
};
rateLimit();
assistant('msg_1', first, { type: 'text', text: '자료부터 읽을게요' });
assistant('msg_1', first, {
  type: 'tool_use',
  id: 'toolu_1',
  name: 'Read',
  input: { file_path: 'notes.md' },
});
toolResult('toolu_1', '메모 내용');

assistant(
  'msg_2',
  { input_tokens: 200, output_tokens: 30 },
  {
    type: 'tool_use',
    id: 'toolu_2',
    name: 'mcp__moida__app_row_save',
    input: { title: '초안', body: '본문은 기록에 남기지 않는다' },
  },
);
toolResult('toolu_2', `토큰 ${process.env.CLAUDE_CODE_OAUTH_TOKEN} 때문에 실패`, true);

/** 작업 토큰으로 moida 도구 하나를 부른다. 실패하면 코드 4로 끝난다 */
async function callTool(name, args) {
  const res = await fetch(moida.url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...moida.headers,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });
  const body = await res.json();
  if (res.status !== 200 || body.result?.isError) {
    process.stderr.write(`${name}을(를) 부르지 못했어요: ${JSON.stringify(body)}\n`);
    process.exit(4);
  }
  return body.result.structuredContent;
}

if (has('delegate') && !prompt.includes('# 맡긴 하위 작업의 결과')) {
  const team = [...prompt.matchAll(/^- (.+?) \(agent_id: ([0-9a-f-]+)\)/gm)];
  await callTool('delegate_task', {
    subtasks: team.map(([, name, id]) => ({
      request_id: randomUUID(),
      to_agent_id: id,
      title: `${name}에게 맡긴 조사`,
      instruction: '자료를 모아 주세요',
    })),
  });
}

const split = /\[fake:split=([^\]]+)\]/.exec(prompt)?.[1];
if (split && !prompt.includes('# 맡긴 하위 작업의 결과')) {
  const [, , memberId] = /^- (.+?) \(agent_id: ([0-9a-f-]+)\)/m.exec(prompt) ?? [];
  await callTool('delegate_task', {
    subtasks: split.split(',').map((path) => ({
      request_id: randomUUID(),
      to_agent_id: memberId,
      kind: 'code',
      title: `나눠 고치기 ${path}`,
      instruction: `${path} 아래를 고쳐 주세요 [fake:edit=${path}/x.ts]`,
      paths: [path],
    })),
  });
}

// 대표의 회차 (O-3): 받을 것 정하기 · 대화로 자동화 제안 (제안하면 회차는 승인을 기다린다)
const deliver = /\[fake:deliver=([a-z_]+)\]/.exec(prompt)?.[1];
const choosing = prompt.includes('set_deliver로 이번 회차의 받을 것을 정합니다');
if (deliver && choosing) await callTool('set_deliver', { deliver, note: '테스트용 CLI가 정함' });
const automate = /\[fake:automate=([^\]]+)\]/.exec(prompt)?.[1];
if (automate && choosing) {
  await callTool('set_deliver', { deliver: 'setting' });
  await callTool('propose_setting', {
    request_id: randomUUID(),
    setting: 'schedule',
    op: 'create',
    fields: {
      title: automate,
      enabled: true,
      mode: 'daily',
      at_time: '08:00',
      time_zone: 'Asia/Seoul',
      instruction: '오늘의 소식을 짧게 정리한다',
      destination: 'chat',
      deliver: 'answer',
      daily_max: 1,
    },
    note: '매일 아침 정리하려고',
  });
}

if (has('approval')) {
  const res = await fetch(moida.url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...moida.headers,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'request_approval',
        arguments: {
          request_id: randomUUID(),
          action: 'sns.post.send',
          target_kind: 'post',
          target_id: randomUUID(),
          target_version: 3,
          note: '공개해 주세요',
        },
      },
    }),
  });
  const body = await res.json();
  if (res.status !== 200 || body.result?.isError) {
    process.stderr.write(`결재를 올리지 못했어요: ${JSON.stringify(body)}\n`);
    process.exit(4);
  }
}

if (has('browse-run-frame')) await browseRun('frame');
else if (has('browse-run')) await browseRun();
else if (has('browse')) await browse();

/**
 * [fake:browse-run] 사이트 일의 code 모드 (2026-11-30): 설정 파일의 browser_run 서버를 진짜 CLI처럼 띄워 MCP로
 * 코드 두 번을 보낸다 (열고 채우기 · 멈추기). 마지막 버튼은 stop()으로 멈춘다 (러너의 browser_run이 멈춘 자리를 쓴다)
 */
async function browseRun(kind = 'form') {
  const server = mcpServers.browser_run;
  const start = /^시작 주소: (\S+)$/m.exec(prompt)?.[1];
  if (!server || !start) {
    process.stderr.write('browser_run 설정이나 시작 주소가 없어요\n');
    process.exit(6);
  }
  const { spawn } = await import('node:child_process');
  const { createInterface } = await import('node:readline');
  const child = spawn(server.command, server.args, { stdio: ['pipe', 'pipe', 'inherit'] });
  const replies = new Map();
  createInterface({ input: child.stdout }).on('line', (line) => {
    const message = JSON.parse(line);
    if (typeof message.id === 'number') replies.set(message.id, message);
  });
  const ask = async (id, method, params) => {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    for (let i = 0; i < 1200 && !replies.has(id); i++) await new Promise((r) => setTimeout(r, 50));
    return replies.get(id);
  };
  const run = async (id, code) => {
    const reply = await ask(id, 'tools/call', { name: 'browser_run', arguments: { code } });
    const body = JSON.parse(reply?.result?.content?.[0]?.text ?? '{}');
    if (!body.ok) {
      process.stderr.write(`browser_run 실패: ${body.error}\n`);
      process.exit(7);
    }
    return body;
  };
  await ask(1, 'initialize', { protocolVersion: '2025-06-18' });
  if (kind === 'frame') {
    // 편집기가 iframe 안: 제목을 채우고, 설정 층만 여는 위의 '발행'은 직접 누른 뒤 층 안의 마지막 버튼에서 frame과 함께 멈춘다
    await run(
      2,
      `await page.goto('${start}'); const f = page.frameLocator('#mainFrame'); await f.locator('#title').fill('시험 글'); await f.getByRole('button', { name: '발행', exact: true }).click(); await shot('설정 층'); return 'ok'`,
    );
    await run(
      3,
      "return stop({ button: { role: 'button', name: '확인 발행', nth: 0, frame: 'mainFrame' }, note: '설정 층을 열었어요' })",
    );
  } else {
    await run(
      2,
      `await page.goto('${start}'); await page.locator('#title').fill('시험 글'); await shot('채움'); return page.title()`,
    );
    await run(
      3,
      "return stop({ button: { role: 'button', name: '게시', nth: 0 }, note: '제목을 채웠어요' })",
    );
  }
  child.stdin.end();
  await new Promise((done) => child.once('close', done));
}

/** 탭 하나에서 식 하나를 돌린다 (Playwright MCP 대신 CDP로 직접) */
async function evaluate(socket, expression) {
  const ws = new WebSocket(socket);
  await new Promise((done) => ws.addEventListener('open', done, { once: true }));
  const reply = await new Promise((done) => {
    ws.addEventListener('message', (e) => done(JSON.parse(String(e.data))), { once: true });
    ws.send(
      JSON.stringify({
        id: 1,
        method: 'Runtime.evaluate',
        params: { expression, returnByValue: true },
      }),
    );
  });
  ws.close();
  return reply.result?.result?.value;
}

async function browse() {
  const args = mcpServers.playwright?.args ?? [];
  const endpoint = args[args.indexOf('--cdp-endpoint') + 1];
  const steps = args[args.indexOf('--output-dir') + 1];
  const start = /^시작 주소: (\S+)$/m.exec(prompt)?.[1];
  if (!endpoint || !steps || !start) {
    process.stderr.write('브라우저 설정이나 시작 주소가 없어요\n');
    process.exit(6);
  }
  // [fake:help] (2026-11-30): 같이 하기에서 이어서 온 실행이면 새 탭을 열지 않고 남긴 탭(지시문의 지금 탭 주소)에서 이어 간다
  const helped = /^같이 하기에서 이어서 합니다: .*지금 탭 주소 (\S+)/m.exec(prompt)?.[1];
  let tab;
  if (has('help') && helped) {
    if (!prompt.includes('분류는 일상으로')) {
      process.stderr.write('관리자의 말이 지시문에 없어요\n');
      process.exit(9);
    }
    const list = await (await fetch(`${endpoint}/json/list`)).json();
    tab = list.find((t) => t.type === 'page' && t.url === helped);
    if (!tab) {
      process.stderr.write(`남긴 탭이 없어요: ${helped}\n`);
      process.exit(8);
    }
  } else tab = await (await fetch(`${endpoint}/json/new?${start}`, { method: 'PUT' })).json();
  // 새 탭은 잠깐 about:blank에서 complete다: 주소가 http(s)로 바뀌고 다 읽힐 때까지 기다린다
  for (let i = 0; i < 100; i++) {
    const ready = await evaluate(
      tab.webSocketDebuggerUrl,
      "/^https?:/.test(location.href) && document.readyState === 'complete'",
    );
    if (ready === true) break;
    await new Promise((done) => setTimeout(done, 100));
  }
  const page = await evaluate(tab.webSocketDebuggerUrl, 'location.href');
  const title = await evaluate(tab.webSocketDebuggerUrl, 'document.title');
  const stop = (body) =>
    writeFileSync(join(process.cwd(), 'browser-stop.json'), JSON.stringify(body));
  // [fake:login-form]: 로그인 화면의 칸을 함께 알린다 (로그인 카드, 값은 적지 않는다)
  const form = {
    fields: [
      { kind: 'id', role: 'textbox', name: '아이디' },
      { kind: 'password', role: 'textbox', name: '비밀번호' },
    ],
    submit: { role: 'button', name: '로그인' },
  };
  // [fake:origins]: 화면이 다른 출처의 파일을 쓰는데 그 출처가 허용 출처에 없으면 멈춘다 (2026-11-29).
  // 127.0.0.3은 요청하지 않은 출처라 러너가 결재에서 뺀다
  const cdn = 'http://127.0.0.2:9';
  const allowed = /^갈 수 있는 출처: (.+)$/m.exec(prompt)?.[1] ?? '';
  if (has('origins') && !allowed.includes(cdn)) {
    await new Promise((done) => setTimeout(done, 800)); // 러너의 요청 기록이 이 탭에 붙을 때까지
    await evaluate(
      tab.webSocketDebuggerUrl,
      `(() => { const i = new Image(); i.src = '${cdn}/app.js'; document.body.append(i); return 1; })()`,
    );
    await new Promise((done) => setTimeout(done, 800));
    return stop({
      stop: 'origins',
      page_url: page,
      origins: [cdn, 'http://127.0.0.3:9'],
      note: '글쓰기 화면이 비었어요',
    });
  }
  // [fake:origins-nav] (2026-11-30): 같은 회사의 다른 하위 도메인(map.)으로 가다 이동 자체가 막히면 그 주소로 멈춘다
  const map = page.replace('://blog.', '://map.');
  if (has('origins-nav') && map !== page && !allowed.includes(new URL(map).origin)) {
    await new Promise((done) => setTimeout(done, 800)); // 러너의 요청 기록이 이 탭에 붙을 때까지
    await evaluate(tab.webSocketDebuggerUrl, `(() => { location.href = '${map}'; return 1; })()`);
    await new Promise((done) => setTimeout(done, 1_000));
    return stop({
      stop: 'origins',
      page_url: map,
      origins: [new URL(map).origin],
      note: '지도 화면으로 가지 못했어요',
    });
  }
  if (String(title).includes('로그인'))
    return stop({ stop: 'login', page_url: page, ...(has('login-form') ? { form } : {}) });
  // [fake:help]: 처음에는 분류를 몰라 같이 하기로 멈춘다. 이어서 오면 사람이 채운 것을 덮지 않는다
  if (has('help') && !helped)
    return stop({
      stop: 'help',
      page_url: page,
      reason: '분류를 모르겠어요',
      ask: '분류를 골라 주세요',
    });
  if (!helped)
    await evaluate(tab.webSocketDebuggerUrl, "document.querySelector('#title').value = '시험 글'");
  writeFileSync(join(steps, 'page-1.jpeg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]));
  stop({
    stop: 'final_click',
    page_url: page,
    button: { role: 'button', name: '게시', nth: 0 },
    note: '제목을 채웠어요',
  });
}

if (has('stubborn')) process.on('SIGTERM', () => {});
if (has('hang') || has('stubborn') || (fixing && has('fix-hang'))) await forever();

if (has('fail')) {
  process.stderr.write('치명적 오류: 모델에 닿지 못했어요\n');
  process.exit(3);
}

if (has('error-result')) {
  say({ type: 'result', subtype: 'error_max_turns', is_error: true, errors: ['턴 수를 넘겼어요'] });
  process.exit(0);
}

// 결과물: 지시문이 알려 준 폴더에 파일을 둔다. 숨김 파일과 폴더는 러너가 빼야 한다
if (has('outputs')) {
  const dir = /만들면 (\S+) 바로 아래에 둡니다/.exec(prompt)?.[1];
  if (!dir) {
    process.stderr.write('지시문에 결과물 폴더가 없어요\n');
    process.exit(5);
  }
  writeFileSync(join(dir, '보고서.md'), '# 보고서\n결과물 시험\n');
  writeFileSync(
    join(dir, 'chart.png'),
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(32, 7),
    ]),
  );
  writeFileSync(join(dir, '.secret'), '숨김 파일');
  mkdirSync(join(dir, 'nested'));
  writeFileSync(join(dir, 'nested', 'inner.txt'), '폴더 안');
}

// 칸이 없는 일의 화면 결과물 (2026-11-29): 러너가 올리기 전에 찍어 본다
if (has('html-out')) {
  const dir = /만들면 (\S+) 바로 아래에 둡니다/.exec(prompt)?.[1];
  writeFileSync(join(dir, '시안.html'), '<!doctype html><html><body><h1>시안</h1></body></html>');
}

// 만들기 작업: 지시문의 "# 재료"에 적힌 파일 폴더를 읽고 위키를 get_wiki로 읽어, 둘을 엮은 파일 하나를 결과물 폴더에 둔다
if (has('make')) {
  const outputs = /만들면 (\S+) 바로 아래에 둡니다/.exec(prompt)?.[1];
  const inputs = /^파일 \((\S+)\):$/m.exec(prompt)?.[1] ?? null;
  const wikis = [...prompt.matchAll(/^- wiki_id: ([0-9a-f-]+)$/gm)].map((m) => m[1]);
  const read = inputs === null ? [] : readdirSync(inputs).sort();
  const pages = [];
  for (const id of wikis) pages.push((await callTool('get_wiki', { wiki_id: id })).body_md);
  writeFileSync(
    join(outputs, '발표.pptx'),
    [
      'PK',
      `재료 파일: ${read.join(', ')}`,
      ...read.map((f) => readFileSync(join(inputs, f)).toString('hex')),
      ...pages,
    ].join('\n'),
  );
}

// 앱 코드 일 (스토어 1-6c): 받은 코드에서 시작해 바뀐 파일만 결과물 폴더에 낸다
if (has('app') || has('app-broken') || has('app-qa')) {
  const outputs = /만들면 (\S+) 바로 아래에 둡니다/.exec(prompt)?.[1];
  const code = /글 파일은 (\S+)에 있어요/.exec(prompt)?.[1];
  // 디자인 문서 (2026-11-25): 화면을 내는 앱 코드 일은 묶음에 design.md가 있어야 한다
  writeFileSync(
    join(outputs, 'design.md'),
    [
      '# 디자인 문서: 시험 앱',
      '## 한 줄',
      '시험하는 사람이 화면을 본다 / 화면: 첫 화면',
      '## 참고한 곳',
      '- 예시 하나 · https://one.example/ · 2026-11-25: 가져온 점 목록 / 하지 않을 점 없음',
      '- 예시 둘 · https://two.example/ · 2026-11-25: 가져온 점 여백 / 하지 않을 점 없음',
      '## 방향',
      '조용한 회색.',
      '## 토큰',
      ':root { --bg: #ffffff; --fg: #17181c; }',
    ].join('\n'),
  );
  if (has('app')) {
    const index = readFileSync(join(code, 'index.html'), 'utf8');
    writeFileSync(
      join(outputs, 'index.html'),
      index.replace('</main>', '  <p class="fake-made">고침</p>\n</main>'),
    );
  }
  if (has('app-broken')) {
    const fixed = fixing && has('app-fix');
    const list = `<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body><a href="${fixed ? './' : '/store'}">처음으로</a></body></html>`;
    writeFileSync(join(outputs, 'list.html'), list);
  }
}

// 앱 QA (2026-11-29, 스토어 16장): 표 · 함수가 있는 앱은 폴더가 든 묶음이라 app.zip으로 낸다
if (has('app-qa')) {
  const outputs = /만들면 (\S+) 바로 아래에 둡니다/.exec(prompt)?.[1];
  const code = /글 파일은 (\S+)에 있어요/.exec(prompt)?.[1];
  const fixed = fixing && has('app-qa-fix');
  const pay = fixed
    ? "const out = await moida.fn('spend', { amount: 1 }); msg.textContent = '남은 포인트 ' + out.left;"
    : "await moida.from('points').insert({ amount: -1 }); msg.textContent = '남은 포인트';";
  const index = readFileSync(join(code, 'index.html'), 'utf8').replace(
    '</main>',
    `  <input id="body"><button id="send">메모 쓰기</button><button id="pay">포인트 쓰기</button><p id="msg"></p>
</main>
<script>
const msg = document.getElementById('msg');
document.getElementById('send').onclick = async () => { await moida.from('notes').insert({ body: document.getElementById('body').value }); msg.textContent = '저장함'; };
document.getElementById('pay').onclick = async () => { ${pay} };
</script>`,
  );
  const features = {
    features: [
      {
        id: 'note',
        name: '메모 쓰기',
        who: 'member',
        path: '',
        steps: [
          { fill: '#body', value: '메모' },
          { click: '#send' },
          { expectRow: { table: 'notes', op: 'insert', via: 'direct' } },
        ],
      },
      {
        id: 'pay',
        name: '포인트 차감',
        who: 'member',
        path: '',
        steps: [
          { click: '#pay' },
          { expectRow: { table: 'points', op: 'insert', via: 'fn:spend' } },
        ],
      },
      {
        id: 'visitor-note',
        name: '방문자 메모 막기',
        who: 'visitor',
        path: '',
        steps: [{ fill: '#body', value: '몰래' }, { click: '#send' }, { expectDenied: true }],
      },
      // 관리자의 일은 콘솔의 길로 (2026-11-29): 앱 관리 › 데이터에서 포인트를 넣는다
      {
        id: 'grant',
        name: '관리자가 포인트 넣기',
        who: 'admin',
        path: '',
        steps: [
          { admin: 'insert', table: 'points', values: { amount: 100 } },
          { expectRow: { table: 'points', op: 'insert', via: 'admin' } },
        ],
      },
    ],
    removed: fixed ? ['icon.svg'] : [],
  };
  const files = {
    'index.html': index,
    'app.js': readFileSync(join(code, 'app.js'), 'utf8'),
    'app.css': readFileSync(join(code, 'app.css'), 'utf8'),
    'moida.json': JSON.stringify({
      moida: 1,
      render: 'static',
      members: true,
      tables: {
        notes: { columns: { body: 'text' }, read: 'member', write: 'member' },
        points: { columns: { amount: 'int' }, read: 'owner', write: 'admin' },
      },
      functions: { spend: { call: 'member', as: 'app' } },
    }),
    'design.md': readFileSync(join(outputs, 'design.md'), 'utf8'),
    'qa/features.json': JSON.stringify(features),
    'functions/spend.ts':
      "import { moida } from 'moida';\nexport default async (input) => {\n  await moida.from('points').insert({ amount: -input.amount });\n  return { left: 9 };\n};\n",
  };
  writeFileSync(join(outputs, 'app.zip'), storedZip(files));
}

/** 압축하지 않은(stored) zip 하나 (러너의 ZipIndex · 서버가 읽는 모양) */
function storedZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const body = Buffer.from(text);
    const path = Buffer.from(name);
    const crc = crc32(body);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(body.length, 22);
    local.writeUInt16LE(path.length, 26);
    locals.push(local, path, body);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(body.length, 24);
    central.writeUInt16LE(path.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, path);
    offset += 30 + path.length + body.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

const text = '초안을 저장했어요';
assistant('msg_3', { input_tokens: 50, output_tokens: 10 }, { type: 'text', text });
say({
  type: 'result',
  subtype: 'success',
  is_error: false,
  duration_ms: 1200,
  num_turns: 3,
  result: text,
  total_cost_usd: 0.01,
  usage: { input_tokens: 350, cache_creation_input_tokens: 10, output_tokens: 60 },
  // 본 줄에 없던 토큰(하위 에이전트 몫)까지 든 합계. 앞에서 센 420에 7이 더해진다
  modelUsage: {
    fake: {
      inputTokens: 350,
      cacheCreationInputTokens: 10,
      cacheReadInputTokens: 500,
      outputTokens: 67,
      costUSD: 0.01,
    },
  },
});
