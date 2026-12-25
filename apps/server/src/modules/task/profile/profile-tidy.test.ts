import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ProfileNoteRow } from '../task.tables';
import { ProfileTidy } from './profile-tidy.policy';

test('메시지와 기록이 많아도 일의 지시 한도 안에 들어가고 메시지는 빠짐없이 실린다', () => {
  const messages = Array.from({ length: ProfileTidy.MESSAGES_MAX }, (_, i) => ({
    instruction: `${i}번째 ${'가'.repeat(600)}`,
    created_at: new Date('2026-12-25T00:00:00Z'),
  }));
  const notes = Array.from({ length: 300 }, (_, i) => ({
    id: `00000000-0000-7000-8000-${String(i).padStart(12, '0')}`,
    block: 'me',
    certainty: 'stated',
    written_by: 'owner',
    body: '짧은 기록',
  })) as unknown as ProfileNoteRow[];
  const fields = ProfileTidy.fields(messages, notes);
  const text = `${fields.messages}\n${fields.notes}`;
  assert.ok(text.length < ProfileTidy.INSTRUCTION_MAX - 2_500, String(text.length));
  assert.equal(String(fields.messages).split('\n').length, messages.length);
  assert.match(String(fields.notes), /짧은 기록$/, '줄 가운데서 끊지 않는다');
  assert.equal(ProfileTidy.fields(messages.slice(0, 5), []).notes, null);
});
