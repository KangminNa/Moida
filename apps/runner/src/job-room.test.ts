import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { Job } from './job';
import { JobRoom } from './job-room';
import { Json } from './json';
import { PromptPack } from './prompt-pack';

// 작업장의 작업 (docs/작업장.md 14.1 W3a): 서버가 실은 room(기억 · 바뀐 것)을 일감 다음, 할 일보다 앞에
const PACK = PromptPack.read(resolve(__dirname, '../../../skills'));

const ROOM = {
  id: 'r1',
  name: '봄 카드뉴스',
  goal: '다음 주까지 5장',
  kind: 'blog',
  brief: [
    {
      id: 'b1',
      section: 'goal',
      body: '카드뉴스 5장',
      by: 'owner',
      proposed_end: '4장으로 줄었어요',
    },
    { id: 'b2', section: 'rejected', body: '파란 배경', by: 'agent', proposed_end: null },
  ],
  since: '2026-12-05T09:30:00.000Z',
  changes: [
    { at: '2026-12-05T10:00:00.000Z', kind: 'version', by: 'owner', text: '초안 v2' },
    { at: '2026-12-05T10:05:00.000Z', kind: 'comment', by: 'member', text: '글씨가 작아요' },
  ],
};

test('기억을 칸마다 · 바뀐 것을 시각 순서로 그린다. room이 없으면 단락이 없다', () => {
  const room = JobRoom.from(Json.of({ room: ROOM }));
  assert.ok(room);
  const part = room.part(PACK);
  assert.match(part, /# 작업: 봄 카드뉴스 \(블로그\)/);
  assert.match(part, /room_id: r1/);
  assert.match(part, /작업의 목표: 다음 주까지 5장/);
  assert.match(
    part,
    /## 목표\n- 카드뉴스 5장 \(id: b1 · 관리자 · 끝낼 것 제안함: 4장으로 줄었어요\)/,
  );
  assert.match(part, /## 버린 안\n- 파란 배경 \(id: b2 · 에이전트\)/);
  assert.match(part, /## 바뀐 것 \(2026-12-05 09:30 이후/);
  assert.match(
    part,
    /- 2026-12-05 10:00 새 버전 · 관리자: 초안 v2\n- 2026-12-05 10:05 댓글 · 회원: 글씨가 작아요/,
  );
  assert.match(part, /정한 결정 · 버린 안이 있으면/, '대표가 아니면 짧은 말');
  assert.equal(part.includes('아직 기억이 없습니다'), false);

  const empty = JobRoom.from(Json.of({ room: { ...ROOM, brief: [], changes: [], since: null } }));
  assert.ok(empty);
  const bare = empty.part(PACK);
  assert.match(bare, /아직 기억이 없습니다/);
  assert.equal(bare.includes('## 바뀐 것'), false);

  assert.equal(JobRoom.from(Json.of({ room: null })), null);
  assert.equal(JobRoom.from(Json.of({})), null);
});

test('대표의 일에는 끝내기 전에 room_brief로 적으라고 하고, 일감 다음 · 할 일 앞에 한 번', () => {
  const job = Job.from(
    Json.of({
      task: { id: 't1', kind: 'general', title: '이어서', payload: {} },
      agent: { name: 'Moda', role: '대표', tool: 'claude', lead: true },
      instruction: '기억을 보고 이어서',
      team: [],
      subtask_results: [],
      rounds_left: 0,
      room: ROOM,
    }),
  );
  const prompt = job.prompt(PACK, true);
  const room = prompt.indexOf('# 작업: 봄 카드뉴스');
  const task = prompt.indexOf('# 할 일: 이어서');
  assert.ok(room >= 0 && room < task, prompt.slice(0, 800));
  assert.equal(prompt.split('# 작업: ').length, 2, '한 번만');
  assert.match(prompt, /이 회차를 끝내기 전에 room_brief로/);
});

test('고른 템플릿을 이름 · 종류 · 버전 · 기계 검사 · 안내로 그린다 (작업장 W4a)', () => {
  const room = JobRoom.from(
    Json.of({
      room: {
        ...ROOM,
        templates: [
          {
            id: 't1',
            kind: 'post',
            name: '뉴스레터',
            n: 3,
            guide: '짧은 문장으로 씁니다.',
            rules: { banned: ['혁신'], minChars: 300, headingMax: 2 },
          },
          { id: 't2', kind: 'card', name: '봄 카드', n: 1, guide: '', rules: {} },
        ],
      },
    }),
  );
  assert.ok(room);
  const part = room.part(PACK);
  assert.match(part, /# 이 작업이 고른 템플릿/);
  assert.match(
    part,
    /- \*\*뉴스레터\*\* \(글 템플릿 v3, template_id: t1\)\n기계 검사: 쓰지 않을 말: 혁신 · 글자 수\(공백 빼고\) 300~ · 제목은 ##까지\n짧은 문장으로 씁니다\./,
  );
  assert.match(part, /- \*\*봄 카드\*\* \(카드뉴스 템플릿 v1, template_id: t2\)/);
  const none = JobRoom.from(Json.of({ room: ROOM }));
  assert.ok(none);
  assert.equal(none.part(PACK).includes('고른 템플릿'), false);
});
