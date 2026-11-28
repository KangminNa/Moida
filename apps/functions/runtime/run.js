import { begin, moida } from './sdk.js';

// 앱 함수 호출 하나 (docs/앱함수.md 3장). 감독이 함수마다 만든 시작 파일이 함수 파일과 이것을 정적으로 싣고 run(함수)를 부른다.
// 표준 입력: { input, trigger, member, secrets, token, server } 한 덩어리 JSON.
// 표준 출력: 결과 한 덩어리 { ok: true, output } | { ok: false, error }. 함수의 로그(console · moida.log)는 표준 오류로 보낸다
// (표준 출력에는 결과만 있게). 끝나면 바로 나간다: 함수가 남긴 타이머 · 연결을 기다리지 않는다.

const encoder = new TextEncoder();

function writeAll(stream, text) {
  const bytes = encoder.encode(text);
  let written = 0;
  while (written < bytes.length) written += stream.writeSync(bytes.subarray(written));
}

function show(value) {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return value.stack || value.message;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export async function run(handler) {
  const job = JSON.parse(await new Response(Deno.stdin.readable).text());
  begin(job);
  for (const level of ['log', 'info', 'warn', 'error', 'debug'])
    console[level] = (...args) => writeAll(Deno.stderr, `${args.map(show).join(' ')}\n`);
  let result;
  try {
    if (typeof handler !== 'function')
      throw new Error('함수 파일은 export default로 함수를 내보내요');
    const output = await handler(job.input ?? null, moida);
    result = JSON.stringify({ ok: true, output: output === undefined ? null : output });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    result = JSON.stringify({ ok: false, error: message.slice(0, 1000) });
  }
  writeAll(Deno.stdout, result);
  Deno.exit(0);
}
