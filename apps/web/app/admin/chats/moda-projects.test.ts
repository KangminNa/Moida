import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { groupByProject, NO_PROJECT } from './moda-projects.ts';

const chat = (id: string, projectId: string | null, updatedAt: string, state = 'done') => ({
  id,
  title: id,
  state,
  projectId,
  updatedAt,
});
const project = (id: string, updatedAt: string, archivedAt: string | null = null) => ({
  id,
  name: `이름 ${id}`,
  archivedAt,
  updatedAt,
});

describe('Moda 화면의 프로젝트 줄', () => {
  test('최근 대화 순 · 대화 없는 프로젝트는 아래 · 프로젝트 없는 대화는 맨 끝', () => {
    const lines = groupByProject(
      [
        chat('a1', 'A', '2026-12-07T01:00:00Z'),
        chat('b1', 'B', '2026-12-07T03:00:00Z', 'working'),
        chat('a2', 'A', '2026-12-07T04:00:00Z', 'waiting_approval'),
        chat('old', null, '2026-12-01T00:00:00Z'),
        chat('lost', 'GONE', '2026-12-07T05:00:00Z'),
      ],
      [
        project('A', '2026-12-01T00:00:00Z'),
        project('B', '2026-12-01T00:00:00Z'),
        project('C', '2026-12-06T00:00:00Z'),
        project('D', '2026-12-06T00:00:00Z', '2026-12-06T01:00:00Z'),
      ],
      ['asking', 'waiting_approval'],
    );
    assert.deepEqual(
      lines.map((l) => [l.key, l.chats.map((c) => c.id), l.working, l.needsMe]),
      [
        ['A', ['a2', 'a1'], false, true],
        ['B', ['b1'], true, false],
        ['C', [], false, false],
        [NO_PROJECT, ['lost', 'old'], false, false],
      ],
    );
  });
});
