import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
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
