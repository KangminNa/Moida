import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { countPeople, groupPeople, type LineRow } from './people-all-views';

// 메일 알림 › 사람 탭의 모으기 · 거르기 (2026-12-01): 같은 주소의 줄은 한 사람, 회원 알림만 켠 회원은 회원 id로,
// 상태는 받는 줄이 있으면 받는 중 · 없고 확인을 기다리면 확인 기다림 · 아무것도 없으면 해지

const at = (n: number) => new Date(Date.UTC(2026, 11, 1, 0, n));
function line(over: Partial<LineRow>): LineRow {
  return {
    row_id: crypto.randomUUID(),
    type: 'app',
    target_id: 'app-1',
    target_name: '여행 일기',
    address: 'a@x.example',
    member_id: null,
    account_id: null,
    person_name: null,
    status: 'active',
    gets_posts: true,
    gets_news: true,
    notify: false,
    asked: [],
    sent_at: null,
    move_to: null,
    move_sent_at: null,
    created_at: at(0),
    last_at: null,
    ...over,
  };
}

describe('groupPeople', () => {
  test('같은 주소의 앱 · 목록 줄은 한 사람, 이름은 목록에 넣은 이름', () => {
    const people = groupPeople(
      [
        line({}),
        line({ type: 'list', target_id: 'list-1', person_name: '하늘', created_at: at(1) }),
        line({ address: 'b@x.example', created_at: at(2) }),
      ],
      new Map(),
      new Map(),
    );
    assert.deepEqual(
      people.map((p) => [p.address, p.lines.length]),
      [
        ['b@x.example', 1],
        ['a@x.example', 2],
      ],
    );
    assert.equal(people[1]?.name, '하늘');
    assert.equal(people[1]?.member, false);
  });

  test('회원 알림만 켠 회원은 회원 id로 모이고 이름 · 앱 이름은 코어에서', () => {
    const [m] = groupPeople(
      [line({ type: 'notify', address: null, row_id: null, member_id: 'm1', target_name: null })],
      new Map([['m1', '앤']]),
      new Map([['app-1', '여행 일기']]),
    );
    assert.equal(m?.key, 'm:m1');
    assert.equal(m?.name, '앤');
    assert.equal(m?.member, true);
    assert.equal(m?.lines[0]?.target_name, '여행 일기');
    assert.equal(m?.state, 'active');
  });

  test('상태: 받는 중 · 확인 기다림 · 해지, 주소 바꾸기도 기다림', () => {
    const [off] = groupPeople(
      [line({ gets_posts: false, gets_news: false })],
      new Map(),
      new Map(),
    );
    assert.equal(off?.state, 'off');
    const [pending] = groupPeople([line({ status: 'pending' })], new Map(), new Map());
    assert.equal(pending?.state, 'pending');
    const [asked] = groupPeople(
      [line({ gets_posts: false, gets_news: false, asked: ['news'] })],
      new Map(),
      new Map(),
    );
    assert.equal(asked?.state, 'pending');
    const [moving] = groupPeople([line({ move_to: 'n@x.example' })], new Map(), new Map());
    assert.equal(moving?.state, 'active', '옛 주소로 계속 받는다');
    assert.equal(moving?.waiting, true);
    assert.deepEqual(countPeople([off, pending, moving].flatMap((p) => (p ? [p] : []))), {
      all: 3,
      subscriber: 3,
      member: 0,
      pending: 2,
      off: 1,
    });
  });

  test('거르기: 종류 · 받는 곳 · 상태 · 찾기 (새 주소로도 찾는다)', () => {
    const [p] = groupPeople(
      [
        line({ move_to: 'new@x.example' }),
        line({ type: 'list', target_id: 'l1', created_at: at(1) }),
      ],
      new Map(),
      new Map(),
    );
    assert.ok(p);
    const none = { kind: null, target: null, state: null, q: null };
    assert.equal(p.matches({ ...none, kind: 'member' }), false);
    assert.equal(p.matches({ ...none, target: 'list:l1' }), true);
    assert.equal(p.matches({ ...none, target: 'app:zz' }), false);
    assert.equal(p.matches({ ...none, state: 'pending' }), true);
    assert.equal(p.matches({ ...none, state: 'off' }), false);
    assert.equal(p.matches({ ...none, q: 'new@' }), true);
  });
});
