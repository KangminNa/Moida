import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ExternalFailure } from '../../platform';
import { ModaBrowserGateway } from './moda-browser.gateway';

// Moda 로그인 기다리기 (W3f-0): Penpot이 콜백에서 거절하면 시간 초과까지 기다리지 않고 그 코드를 싣는다
const PENPOT = 'https://design.example.com';
type Tab = (e: string) => Promise<Record<string, unknown>>;
const waitProfile = (tab: Tab): Promise<string> =>
  (
    ModaBrowserGateway as unknown as { waitProfile(t: Tab, p: string): Promise<string> }
  ).waitProfile(tab, PENPOT);

describe('ModaBrowserGateway.waitProfile', () => {
  test('Penpot이 error로 돌려보내면 그 코드로 바로 실패', async () => {
    const tab: Tab = async () => ({ origin: PENPOT, path: '/', error: 'registration-disabled' });
    await assert.rejects(waitProfile(tab), /거절했어요 \(registration-disabled\)/);
  });

  test('코드 모양이 아니면 싣지 않고 프로필을 기다린다', async () => {
    const id = '0190f0f0-0000-7000-8000-000000000001';
    const tab: Tab = async (e) =>
      e.includes('get-profile') ? { id } : { origin: PENPOT, path: '/', error: '<script>' };
    assert.equal(await waitProfile(tab), id);
  });
});

// Moda 탭 (2026-12-07): 남겨 둔 탭이 목록에는 있는데 죽었으면 새로 로그인해 한 번만 다시 한다
describe('ModaBrowserGateway.openDesign', () => {
  type Sent = [string, Record<string, unknown>];
  const FILE = `${PENPOT}/#/workspace?team-id=t&file-id=f`;
  const OTHER = `${PENPOT}/#/workspace?team-id=t&file-id=g`;

  /** CDP 대신 부른 것을 적고, dead에 든 탭의 Page · Runtime 명령은 브라우저처럼 거절한다 */
  const fake = (dead: Set<string>) => {
    const sent: Sent[] = [];
    let made = 0;
    const live = new Set<string>();
    const sessions = new Map<string, string>();
    const gw = new ModaBrowserGateway() as unknown as {
      openDesign: ModaBrowserGateway['openDesign'];
      browser: (s: AbortSignal, use: (send: unknown) => Promise<unknown>) => Promise<unknown>;
      signIn: (send: unknown, ctx: string) => Promise<[unknown, string, string]>;
    };
    const send = async (method: string, params: Record<string, unknown> = {}, sid?: string) => {
      sent.push([method, params]);
      if (method === 'Target.getTargets')
        return { targetInfos: [...live].map((targetId) => ({ targetId, type: 'page' })) };
      if (method === 'Target.createBrowserContext') return { browserContextId: `ctx${made + 1}` };
      if (method === 'Target.getTargetInfo')
        return {
          targetInfo: { type: 'page', attached: false, url: `${PENPOT}/?token=비밀#/x` },
        };
      if (method === 'Target.attachToTarget') {
        sessions.set(`s-${params.targetId}`, String(params.targetId));
        return { sessionId: `s-${params.targetId}` };
      }
      if (sid && dead.has(sessions.get(sid) ?? ''))
        throw new ExternalFailure('서버 브라우저: Not attached to an active page');
      if (method === 'Runtime.evaluate') return { result: { value: { ready: 'complete' } } };
      return {};
    };
    gw.browser = (_s, use) => use(send);
    gw.signIn = async () => {
      made += 1;
      live.add(`tab${made}`);
      return [null, `tab${made}`, 'profile'];
    };
    const open = (url: string) => gw.openDesign(PENPOT, url, (u) => u);
    return { open, sent, logins: () => made };
  };

  test('살아 있는 탭은 그대로 쓰고 같은 파일이면 다시 읽지 않는다', async () => {
    const f = fake(new Set());
    assert.equal(await f.open(FILE), true);
    assert.equal(await f.open(FILE), false);
    assert.equal(await f.open(OTHER), true);
    assert.equal(f.logins(), 1);
    assert.equal(f.sent.filter(([m]) => m === 'Page.reload').length, 2);
  });

  test('남은 탭이 죽었으면 그 컨텍스트를 버리고 새로 로그인해 연다', async () => {
    const dead = new Set<string>();
    const f = fake(dead);
    assert.equal(await f.open(FILE), true);
    dead.add('tab1');
    assert.equal(await f.open(FILE), true, '같은 파일이어도 새 탭에 다시 연다');
    assert.equal(f.logins(), 2);
    assert.ok(
      f.sent.some(
        ([m, p]) => m === 'Target.disposeBrowserContext' && p.browserContextId === 'ctx1',
      ),
    );
  });

  test('새 탭도 죽으면 처음 탭의 상태를 싣고 실패한다 (질의 문자열 · 해시는 싣지 않음)', async () => {
    const dead = new Set<string>();
    const f = fake(dead);
    await f.open(FILE);
    dead.add('tab1');
    dead.add('tab2');
    await assert.rejects(f.open(OTHER), (e: Error) => {
      assert.match(e.message, /Not attached to an active page/);
      assert.match(
        e.message,
        /처음 탭: 종류 page · 붙음 아니오 · https:\/\/design\.example\.com\//,
      );
      assert.doesNotMatch(e.message, /비밀|token/);
      return true;
    });
    assert.equal(f.logins(), 2, '한 번만 다시 한다');
  });
});
