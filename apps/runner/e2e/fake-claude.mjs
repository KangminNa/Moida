#!/usr/bin/env node
// 테스트용 가짜 Claude CLI. claude -p --output-format stream-json이 내는 줄을 그대로 흉내 낸다.
// 러너는 AI CLI에게 환경 변수를 거의 넘기지 않으므로, 무엇을 할지는 지시문 안의 표시로 정한다.
//   [fake:spy=<파일>]   받은 인자·환경·폴더를 파일에 적는다 (작업 폴더의 photos/에 받은 사진의 이름 · sha256도)
//   [fake:hang]         끝나지 않는다
//   [fake:stubborn]     끝나지 않고 SIGTERM도 듣지 않는다
//   [fake:listen]      도중에 온 말 하나를 읽을 때까지 일하다가 그 말을 넣어 답한다 (이어서 말하기)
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
//   [fake:browse]       브라우저 작업의 AI처럼: playwright 설정의 CDP 주소로 지시문의 시작 주소를 새 탭으로 열고, 로그인 화면이면
//                       browser-stop.json에 login을, 아니면 제목 칸을 채우고 단계 화면 하나를 --output-dir에 두고 final_click을 쓴다
//   [fake:browse-frame] (browse와 함께, 2026-11-30) 편집기가 iframe 안인 사이트: 위의 '발행'(설정 층)은 누르고 층 안의 '확인 발행'에서 frame과 함께 멈춘다
//   [fake:login-form]   (browse와 함께) 로그인 화면이면 login에 로그인 칸(아이디 · 비밀번호 · 로그인 단추)을 함께 적는다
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
import { createInterface } from 'node:readline';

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

// 열린 입력(--input-format stream-json): 지시도 도중에 온 말도 한 줄씩 오고, 읽을 때 되돌려 알린다 (--replay-user-messages)
const listening = process.argv.includes('--input-format');
const inbox = [];
let arrived = () => {};
if (listening)
  createInterface({ input: process.stdin }).on('line', (line) => {
    inbox.push(JSON.parse(line));
    arrived();
  });
const nextSaid = async () => {
  while (inbox.length === 0)
    await new Promise((resolve) => {
      arrived = resolve;
    });
  const said = inbox.shift();
  process.stdout.write(`${JSON.stringify({ ...said, isReplay: true })}\n`);
  return said.message.content;
};
const readAll = () =>
  new Promise((resolve) => {
    let text = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      text += chunk;
    });
    process.stdin.on('end', () => resolve(text));
  });
const prompt = listening ? await nextSaid() : await readAll();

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

// 맨 위 일은 맡기기 전에 설계를 정하고 하위 작업마다 단계 번호를 적는다 (2026-12-08 설계 먼저)
async function design() {
  await callTool('set_plan', {
    why: '시험용 설계',
    steps: [{ what: '나눠 맡기기', why: '시험', goal: ['맡긴 일이 끝남'] }],
    criteria: ['맡긴 일이 모두 끝남'],
  });
}

// 화면에서 하다가 폴더로 옮긴다 (docs/허브.md 5d-11장): 옮기면 이 실행은 러너가 끄고, 같은 회차가 그 폴더에서 이어진다
const enter = /\[fake:enter=([^\]]+)\]/.exec(prompt)?.[1];
if (enter && !prompt.includes('# 화면에서 폴더로 옮긴 일')) {
  const found = '받기를 누르면 배송일이 빈 주문에서 멈춘다';
  const moved = await callTool('work_in_folder', { folder: enter, found });
  if (!moved.moved) process.exit(4);
  await forever();
}

if (has('delegate') && !prompt.includes('# 맡긴 하위 작업의 결과')) {
  await design();
  const team = [...prompt.matchAll(/^- (.+?) \(agent_id: ([0-9a-f-]+)\)/gm)];
  await callTool('split', {
    subtasks: team.map(([, name, id]) => ({
      request_id: randomUUID(),
      to_agent_id: id,
      title: `${name}에게 맡긴 조사`,
      instruction: '자료를 모아 주세요',
      step: 1,
    })),
  });
}

const split = /\[fake:split=([^\]]+)\]/.exec(prompt)?.[1];
if (split && !prompt.includes('# 맡긴 하위 작업의 결과')) {
  const [, , memberId] = /^- (.+?) \(agent_id: ([0-9a-f-]+)\)/m.exec(prompt) ?? [];
  await design();
  await callTool('split', {
    subtasks: split.split(',').map((path) => ({
      request_id: randomUUID(),
      to_agent_id: memberId,
      kind: 'code',
      title: `나눠 고치기 ${path}`,
      instruction: `${path} 아래를 고쳐 주세요 [fake:edit=${path}/x.ts]`,
      paths: [path],
      step: 1,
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
          action: 'sns.post.publish',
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

if (has('browse')) await browse();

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
  // [fake:browse-frame]: 편집기가 iframe 안. 제목을 채우고 설정 층만 여는 위의 '발행'은 직접 누른 뒤 층 안의 마지막 버튼에서 멈춘다
  if (has('browse-frame')) {
    const inner = "document.querySelector('#mainFrame')?.contentDocument";
    for (let i = 0; i < 50; i++) {
      if (
        (await evaluate(tab.webSocketDebuggerUrl, `!!${inner}?.querySelector('#title')`)) === true
      )
        break;
      await new Promise((done) => setTimeout(done, 100));
    }
    await evaluate(
      tab.webSocketDebuggerUrl,
      `(() => { const d = ${inner}; d.querySelector('#title').value = '시험 글'; [...d.querySelectorAll('button')].find((b) => b.textContent === '발행').click(); return 1; })()`,
    );
    return stop({
      stop: 'final_click',
      page_url: page,
      button: { role: 'button', name: '확인 발행', nth: 0, frame: 'mainFrame' },
      note: '설정 층을 열었어요',
    });
  }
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
  const dir = /파일은 (\S+) 바로 아래에 둡니다/.exec(prompt)?.[1];
  if (!dir) {
    process.stderr.write('지시문에 결과물 폴더가 없어요\n');
    process.exit(5);
  }
  writeFileSync(join(dir, '보고서.csv'), '항목,값\n결과물,시험\n');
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
  const dir = /파일은 (\S+) 바로 아래에 둡니다/.exec(prompt)?.[1];
  writeFileSync(join(dir, '시안.html'), '<!doctype html><html><body><h1>시안</h1></body></html>');
}

const text = has('listen') ? `들은 말: ${await nextSaid()}` : '초안을 저장했어요';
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
