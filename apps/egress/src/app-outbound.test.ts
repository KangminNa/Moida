import assert from 'node:assert/strict';
import { once } from 'node:events';
import { connect, createServer, type Server, type Socket } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { AppOutbound } from './app-outbound';
import { EgressProxy } from './egress-proxy';

// 앱 함수 칸의 나가는 프록시 (docs/앱함수.md 5장): Proxy-Authorization의 앱 id · 호출 토큰을 서버에 물어 그 앱의 outbound로만.
// 서버 대신 묻는 함수를, 바깥 목적지 대신 받은 바이트를 돌려주는 가짜 서버를 끼운다

const APP = '0190c0de-0000-7000-8000-00000000000a';
const OTHER = '0190c0de-0000-7000-8000-00000000000b';
const TOKEN = `${APP}.live-token-abcdefgh`;
const basic = (app: string, token: string) =>
  `Basic ${Buffer.from(`${app}:${token}`).toString('base64')}`;

describe('앱 함수의 outbound', () => {
  let asked: string[];
  let clock: number;
  const rule = () =>
    new AppOutbound(
      async (app, token) => {
        asked.push(`${app}:${token}`);
        return app === APP && token === TOKEN ? ['api.toss.im'] : null;
      },
      () => clock,
    );

  test('인증의 앱이 적은 호스트만, 서버의 답은 잠깐 기억한다', async () => {
    asked = [];
    clock = 0;
    const outbound = rule();
    assert.equal(await outbound.allows('api.toss.im', basic(APP, TOKEN)), true);
    assert.equal(await outbound.allows('API.TOSS.IM.', basic(APP, TOKEN)), true);
    assert.equal(await outbound.allows('evil.example.com', basic(APP, TOKEN)), false);
    assert.equal(asked.length, 1);
    clock = AppOutbound.CACHE_MS + 1;
    await outbound.allows('api.toss.im', basic(APP, TOKEN));
    assert.equal(asked.length, 2, '기억이 지나면 다시 묻는다');
  });

  test('인증이 없거나 틀리거나 다른 앱의 토큰이면 거절한다', async () => {
    asked = [];
    clock = 0;
    const outbound = rule();
    assert.equal(await outbound.allows('api.toss.im'), false);
    assert.equal(await outbound.allows('api.toss.im', 'Bearer x'), false);
    assert.equal(await outbound.allows('api.toss.im', basic('not-a-uuid', TOKEN)), false);
    assert.equal(await outbound.allows('api.toss.im', basic(OTHER, TOKEN)), false);
    assert.deepEqual(asked, [`${OTHER}:${TOKEN}`]);
  });

  test('서버에 묻지 못하면 거절한다', async () => {
    const outbound = new AppOutbound(async () => {
      throw new Error('서버 없음');
    });
    assert.equal(await outbound.allows('api.toss.im', basic(APP, TOKEN)), false);
  });
});

describe('앱 함수 규칙으로 뜬 프록시', () => {
  let upstream: Server;
  let upstreamPort: number;
  let proxy: EgressProxy;
  let proxyPort: number;

  before(async () => {
    upstream = createServer((socket) => socket.pipe(socket));
    upstream.listen(0, '127.0.0.1');
    await once(upstream, 'listening');
    upstreamPort = (upstream.address() as { port: number }).port;
    const outbound = new AppOutbound(async (app, token) =>
      app === APP && token === TOKEN ? ['api.toss.im'] : null,
    );
    proxy = new EgressProxy(
      outbound,
      () => {},
      async () => {
        const socket = connect(upstreamPort, '127.0.0.1');
        await once(socket, 'connect');
        return socket;
      },
    );
    proxyPort = (await proxy.listen(0, '127.0.0.1')).port;
  });

  after(async () => {
    await proxy.close();
    upstream.close();
  });

  async function status(target: string, auth: string | null): Promise<number> {
    const socket: Socket = connect(proxyPort, '127.0.0.1');
    await once(socket, 'connect');
    const header = auth ? `Proxy-Authorization: ${auth}\r\n` : '';
    socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n${header}\r\n`);
    const [chunk] = (await once(socket, 'data')) as [Buffer];
    socket.destroy();
    return Number(chunk.toString('utf8').split(' ')[1]);
  }

  test('토큰이 맞고 그 앱의 outbound면 터널을 연다', async () => {
    assert.equal(await status('api.toss.im:443', basic(APP, TOKEN)), 200);
  });

  test('outbound 밖 · 인증 없음 · 443이 아닌 포트는 403', async () => {
    assert.equal(await status('evil.example.com:443', basic(APP, TOKEN)), 403);
    assert.equal(await status('api.toss.im:443', null), 403);
    assert.equal(await status('api.toss.im:80', basic(APP, TOKEN)), 403);
  });
});
