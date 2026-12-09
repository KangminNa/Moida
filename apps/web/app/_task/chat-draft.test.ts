import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { chatDraftHref, type DraftRef, draftOf } from './chat-draft.ts';

// 대화로 맡기기 (2026-11-28): 콘솔의 "맡기기"는 지시 글 · 참조를 채운 새 대화를 /admin/chat?draft=…&refs=…로 연다.
// 주소는 누구나 만들 수 있어 읽을 때 모양이 틀린 참조는 버린다 (서버가 다시 확인한다)

const ID = '0192f3a4-5b6c-7d8e-9f00-112233445566';

/** 주소 → 읽은 값 (page.tsx가 주소의 값을 읽어 넘기는 것과 같다) */
function readBack(href: string): ReturnType<typeof draftOf> {
  const query = new URL(href, 'https://moida.example').searchParams;
  return draftOf({ draft: query.get('draft') ?? undefined, refs: query.get('refs') ?? undefined });
}

describe('chatDraftHref → draftOf', () => {
  test('글과 참조가 주소를 지나 그대로 돌아온다 (한글 · 줄바꿈 · & 포함)', () => {
    const refs: DraftRef[] = [{ kind: 'output', id: ID, title: '카페 & 지도', image: false }];
    const href = chatDraftHref('이 글을\n요약해 줘 & 정리', refs);
    assert.ok(href.startsWith('/admin/chat?'));
    assert.deepEqual(readBack(href), { text: '이 글을\n요약해 줘 & 정리', refs });
  });

  test('참조가 없으면 refs를 싣지 않는다', () => {
    assert.equal(
      new URL(chatDraftHref('하나'), 'https://x.example').searchParams.has('refs'),
      false,
    );
  });

  test('글은 4000자, 참조는 10개까지', () => {
    const many = Array.from(
      { length: 12 },
      (_, i): DraftRef => ({
        kind: 'post',
        id: ID.replace(/6$/, String(i % 10)),
        title: `글 ${i}`,
        image: false,
      }),
    );
    const back = readBack(chatDraftHref('가'.repeat(5000), many));
    assert.equal(back.text.length, 4000);
    assert.equal(back.refs.length, 10);
  });
});

describe('draftOf: 손으로 만든 주소', () => {
  test('모르는 종류 · id 모양이 아닌 것 · 객체가 아닌 것은 버리고, 제목이 없으면 id로', () => {
    const refs = JSON.stringify([
      { kind: 'secret', id: ID, title: 'x' },
      { kind: 'output', id: '../../etc', title: 'x' },
      'output',
      null,
      { kind: 'output', id: ID, image: true },
    ]);
    assert.deepEqual(draftOf({ draft: '맡기기', refs }).refs, [
      { kind: 'output', id: ID, title: ID, image: true },
    ]);
  });

  test('refs가 JSON이 아니거나 배열이 아니면 참조 없이 글만', () => {
    assert.deepEqual(draftOf({ draft: '글', refs: '{not json' }), { text: '글', refs: [] });
    assert.deepEqual(draftOf({ draft: '글', refs: '{"kind":"output"}' }), { text: '글', refs: [] });
    assert.deepEqual(draftOf({}), { text: '', refs: [] });
  });
});
