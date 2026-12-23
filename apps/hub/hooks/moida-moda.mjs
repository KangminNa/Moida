// Claude Code · Codex가 사용자의 Moda에게 일을 맡기는 MCP 서버 (stdio, A2, docs/허브.md 5v). Moida 앱이 ~/.moida/bin에 넣는다.
//
//   node moida-moda.mjs <claude_code|codex>
//
// 도구 목록은 여기 두고 부르기만 앱의 창구(POST /moda)에 넘긴다. 토큰은 앱만 갖고, 맡기기 전에는 앱이 사용자에게 묻는다.
// Moda가 띄운 도구(MOIDA_BY_MODA)에서는 맡기지 않는다: Moda가 스스로에게 일을 늘리지 않게. Node 내장 모듈만 쓴다.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

// 앱은 45초 안에 답한다 (Codex는 도구를 60초까지 기다린다)
const TIMEOUT_MS = 55_000;
const PROTOCOL = '2025-06-18';
const uuid = { type: 'string', format: 'uuid' };

const TOOLS = [
  {
    name: 'moda_ask',
    description:
      '사용자의 Moda 에이전트에게 일을 맡긴다. 새 세션이 사용자의 컴퓨터에서 따로 돌고 이 대화는 기다리지 않는다. 사용자가 "Moda에게 맡겨", "따로 돌려 줘"처럼 맡기라고 했을 때만 부른다. 스스로 정해 맡기지 않는다. 부르면 Moida 앱이 사용자에게 확인을 받는다. Moda는 이 대화를 모르니 message에 무엇을 왜 하는지, 볼 파일, 끝났다고 볼 기준을 적는다. 비밀번호 · 토큰은 적지 않는다. 맡긴 세션에 이어서 말하려면 task를 준다.',
    inputSchema: {
      type: 'object',
      properties: {
        request_id: { ...uuid, description: '새로 만든 UUID. 다시 부를 때는 같은 값' },
        message: { type: 'string', maxLength: 8000, description: '맡길 일' },
        goal: { type: 'string', maxLength: 500, description: '끝났을 때의 모습 한 줄' },
        task: { ...uuid, description: '이어서 말할 세션 (moda_ask가 준 task)' },
        where: {
          type: 'string',
          enum: ['copy', 'here', 'none'],
          description:
            'copy(기본): 지금 저장소의 사본과 새 브랜치에서 (커밋한 것만 있다). here: 지금 폴더에서 바로 (사용자가 원할 때만). none: 폴더가 필요 없는 일 (조사 · 앱 다루기)',
        },
      },
      required: ['request_id', 'message'],
    },
    annotations: {
      title: 'Moda에게 맡기기',
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: true,
    },
  },
  {
    name: 'moda_check',
    description:
      'Moda에게 맡긴 일을 본다. task 없이 부르면 이 도구에서 맡긴 일의 목록, task를 주면 그 일의 상태 · 새 소식 · 답이다. 사용자가 물었거나 결과가 필요할 때 부르고 되풀이해 부르지 않는다. 승인은 사용자가 콘솔에서 한다.',
    inputSchema: {
      type: 'object',
      properties: {
        task: {
          ...uuid,
          description: 'moda_ask가 준 task. 확인을 기다리는 중이면 그때의 request_id',
        },
        after: { type: 'integer', minimum: 0, description: '이 번호 뒤의 소식만' },
        wait_seconds: {
          type: 'integer',
          minimum: 0,
          maximum: 25,
          description: '새 소식을 기다릴 초 (기본 0)',
        },
      },
    },
    annotations: {
      title: 'Moda에게 맡긴 일 보기',
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },
];

const OFF = 'Moida 앱이 꺼져 있거나 Moda에게 맡기기가 꺼져 있어요. 사용자에게 알려 주세요.';
const BY_MODA = 'Moda가 띄운 도구에서는 맡길 수 없어요. 직접 하세요.';
const say = (text, isError) => ({ content: [{ type: 'text', text }], isError });

async function call(name, args) {
  if (process.env.MOIDA_BY_MODA) return say(BY_MODA, true);
  try {
    const file = join(dirname(fileURLToPath(import.meta.url)), '..', 'moda-window.json');
    const { url, secret } = JSON.parse(readFileSync(file, 'utf8'));
    if (!/^http:\/\/127\.0\.0\.1:\d{1,5}\/moda$/.test(url)) throw new Error('자리');
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` },
      body: JSON.stringify({ tool: process.argv[2], name, args, cwd: process.cwd() }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(String(res.status));
    const { text, isError } = await res.json();
    return say(String(text), isError === true);
  } catch {
    return say(OFF, true);
  }
}

async function answer({ method, params }) {
  if (method === 'initialize')
    return {
      protocolVersion:
        typeof params?.protocolVersion === 'string' ? params.protocolVersion : PROTOCOL,
      capabilities: { tools: {} },
      serverInfo: { name: 'moida-moda', title: 'Moda에게 맡기기', version: '1' },
    };
  if (method === 'ping') return {};
  if (method === 'tools/list') return { tools: TOOLS };
  if (method === 'tools/call') return call(params?.name, params?.arguments ?? {});
  return null;
}

const send = (msg) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
let busy = 0;
let ended = false;
const leave = () => ended && busy === 0 && process.exit(0);

createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY })
  .on('line', async (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      send({ id: null, error: { code: -32700, message: 'JSON이 아니에요' } });
      return;
    }
    // 알림에는 답하지 않는다
    if (msg?.id === undefined || msg.id === null) return;
    busy++;
    const result = await answer(msg);
    busy--;
    if (result) send({ id: msg.id, result });
    else send({ id: msg.id, error: { code: -32601, message: `모르는 메서드예요: ${msg.method}` } });
    leave();
  })
  .on('close', () => {
    ended = true;
    leave();
  });
