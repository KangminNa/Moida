import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SpotAt } from '../page/page-map';
import type { PageSnap } from '../page/page-snap';
import type { PageTrait } from '../page/page-trait';
import { WalkRule } from './walk-rule';

// 무엇을 열고 무엇을 열지 않는가 (docs/허브.md 8n-9장)

const HOME = 'https://gw.example.com/';
const rule = new WalkRule((at) => new URL(at).host === 'gw.example.com');

interface Made {
  readonly button?: boolean;
  readonly trait?: Partial<PageTrait>;
  /** 화면에 글을 넣는 칸이 있다 */
  readonly form?: boolean;
  readonly line?: string;
}

function opens(name: string, { button = false, trait, form, line }: Made = {}) {
  const item = { n: 1, kind: 'press', name, text: '', button, url: HOME };
  const items = new Map<number, object>([[1, item]]);
  if (form) items.set(2, { n: 2, kind: 'text', name: '제목' });
  const has = {
    ...{ role: '', href: '', download: false, menu: false, folds: false, toggle: false },
    ...trait,
  };
  const page = { items, lines: [line ?? `[1] ${name}`], trait: () => has };
  return rule.opens(
    page as unknown as PageSnap,
    { item, spot: { kind: 'press', name } } as unknown as SpotAt,
  );
}
const button = { button: true };
const menu = { trait: { menu: true } };

test('메뉴 · 링크 · 화면을 여는 단추는 연다', () => {
  for (const name of ['근태', '승인 내역', '삭제 이력', '휴지통'])
    assert.equal(opens(name), true, name);
  for (const name of ['새 문서', '설정', 'New note']) assert.equal(opens(name, button), true, name);
  assert.equal(opens('등록', button), true, '목록 화면의 등록은 쓰는 화면을 연다');
  assert.equal(opens('주문', { trait: { menu: true, folds: true } }), true, '펼치는 메뉴의 머리');
});

test('바꾸는 단추와 나가는 단추는 이름을 남기고 열지 않는다', () => {
  for (const name of ['저장', '전체 승인', '상신', '오늘 출근', 'Delete', 'Mark all read'])
    assert.equal(opens(name, button), 'change', name);
  assert.equal(opens('결제', menu), 'change', '펼치지도 옮겨 가지도 않으면 하는 일이다');
  for (const name of ['로그아웃', 'Sign out', '회원 탈퇴'])
    assert.equal(opens(name), 'leave', name);
});

test('모르는 단추 · 쓰는 화면의 등록 · 목록의 줄 · 켜고 끄는 것은 누르지 않는다', () => {
  assert.equal(opens('좋은 하루', button), null);
  assert.equal(opens('등록', { ...button, form: true }), null);
  assert.equal(opens('김민준', { line: '[1] 김민준 | 010-0000-0000' }), null);
  assert.equal(opens('알림', { ...button, trait: { toggle: true } }), null);
});

test('주소가 바꾸는 말이거나 파일이거나 다른 사이트면 열지 않는다', () => {
  const to = (href: string, download = false) => opens('바로 가기', { trait: { href, download } });
  assert.equal(to('/orders/list'), true);
  assert.equal(to('/leave/new'), true, '휴가 화면의 주소');
  for (const href of ['/orders/3/delete', '/auth/logout', '/attend?today=1', '/x?action=markRead'])
    assert.equal(to(href), null, href);
  assert.equal(to('/files/report.xlsx'), null);
  assert.equal(to('https://other.example.net/'), null);
  assert.equal(to('/files/1', true), null);
});
