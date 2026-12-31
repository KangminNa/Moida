import { connect } from 'node:net';
import { HandError } from '../hands';
import type { ShellProcs } from '../shell/shell-procs';
import { servedAt } from './shot-address';

/** 개발 서버가 주소를 내고 듣기 시작할 때까지 */
const READY_MS = 40_000;

/** 작업이 켠 명령이 출력한 주소가 답할 때까지 기다린다 (docs/허브.md 5d-3장). port는 주소가 여럿일 때 고르는 것 */
export async function devServer(
  procs: Pick<ShellProcs, 'said'>,
  procId: string,
  port: unknown,
  signal: AbortSignal,
): Promise<{ readonly origin: string; readonly others: readonly string[] }> {
  const until = Date.now() + READY_MS;
  let found: string[] = [];
  while (Date.now() < until) {
    signal.throwIfAborted();
    const said = procs.said(procId);
    if (said === null)
      throw new HandError('no_proc', '개발 서버가 꺼져 있어요. shell.start로 다시 켜요');
    found = servedAt(said);
    const origin =
      typeof port === 'number' && port > 0 ? found.find((o) => portOf(o) === port) : found[0];
    if (origin && (await listens(origin)))
      return { origin, others: found.filter((o) => o !== origin) };
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new HandError(
    'timeout',
    found.length
      ? `개발 서버가 답하지 않아요 (${found.join(' · ')})`
      : '개발 서버의 출력에 이 컴퓨터의 주소(http://localhost:포트)가 없어요. shell.peek으로 봐요',
  );
}

const portOf = (origin: string): number => {
  const at = new URL(origin);
  return Number(at.port) || (at.protocol === 'https:' ? 443 : 80);
};

function listens(origin: string): Promise<boolean> {
  return new Promise((resolve) => {
    const host = new URL(origin).hostname.replace(/^\[|\]$/g, '');
    const socket = connect({ port: portOf(origin), host, autoSelectFamily: true });
    const end = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(1000, () => end(false));
    socket.once('connect', () => end(true));
    socket.once('error', () => end(false));
  });
}
