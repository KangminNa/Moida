import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { InvalidRequest } from '../../platform';
import { SessionLeftPolicy } from './session-left.policy';
import { SessionLeftAnswerInput } from './session-left-answer.input';
import { type LeftItem, type LeftTurn, SessionLeftAskPolicy } from './session-left-ask.policy';

const at = (day: number, hour = 0) => new Date(Date.UTC(2026, 11, day, hour));
const turn = (n: number, day: number, say: string, answer: string): LeftTurn => ({
  n,
  day: `12-${day}`,
  at: at(day),
  say,
  answer,
  notes: [],
});
const item = (id: string, day: number, text: string): LeftItem => ({
  id,
  text,
  at: at(day),
  origin: '검토를 마쳤어요. 만료된 토큰 테스트는 다음에 할게요.',
});

describe('남은 일과 뒤의 회차 맞추기', () => {
  const left = item('a', 10, '만료된 토큰 테스트를 아직 쓰지 않음');

  test('낱말 둘 이상이 함께 나온 뒤의 회차만 보인다', () => {
    const asked = SessionLeftAskPolicy.of(
      [left, item('b', 10, '엑셀 받기 버튼 색을 정해야 함')],
      [
        turn(1, 9, '토큰 테스트 봐줘', '만료된 토큰 테스트를 봤어요'),
        turn(2, 11, '날씨 알려줘', '맑아요'),
        turn(3, 12, '토큰 테스트 이어서', '만료된 토큰 테스트를 더했어요'),
      ],
    );
    assert.ok(asked);
    assert.deepEqual(
      asked.items.map((i) => i.id),
      ['a'],
    );
    assert.match(asked.text, /k1 \| 12-10 \| 만료된 토큰 테스트를 아직 쓰지 않음/);
    assert.match(asked.text, /볼 회차: 3\n/);
    assert.match(asked.text, /\[3\] 12-12 사람: 토큰 테스트 이어서\n답: 만료된/);
    assert.doesNotMatch(asked.text, /\[1\]|\[2\]/);
  });

  test('맞는 회차가 없으면 묻지 않는다', () => {
    assert.equal(SessionLeftAskPolicy.of([left], [turn(1, 12, '날씨', '맑아요')]), null);
    assert.equal(SessionLeftAskPolicy.of([], [turn(1, 12, '토큰 테스트', '했어요')]), null);
  });

  test('열두 줄까지, 긴 답은 낱말이 나온 자리를 보인다', () => {
    const many = Array.from({ length: 15 }, (_, i) =>
      item(`i${i}`, 10, `만료된 토큰 테스트 ${i}번`),
    );
    const long = `${'앞의 다른 이야기예요. '.repeat(120)}만료된 토큰 테스트를 더했어요.`;
    const asked = SessionLeftAskPolicy.of(many, [turn(1, 12, '이어서', long)]);
    assert.equal(asked?.items.length, SessionLeftAskPolicy.ITEMS);
    assert.match(asked?.text ?? '', /만료된 토큰 테스트를 더했어요/);
    assert.ok((asked?.text.length ?? 0) < 24_000);
  });
});

describe('끝났다는 근거', () => {
  const turns: LeftTurn[] = [
    {
      ...turn(4, 12, '커밋해', '만료된 **토큰** 테스트를 더했고 모두 통과했어요.'),
      notes: [{ kind: 'made', text: '토큰 만료 테스트 세 개를 더했다' }],
    },
  ];
  const proven = (quote: string, day = 10, n = 4) =>
    SessionLeftPolicy.proven({ at: 0, how: 'done', turn: n, quote }, at(day), turns);

  test('옮겨 적은 말이 그 회차에 있어야 한다 (띄어쓰기 · 꾸밈은 보지 않는다)', () => {
    assert.equal(proven('토큰 테스트를 더했고 모두 통과'), true);
    assert.equal(proven('토큰 만료 테스트 세 개를 더했다'), true, '그 회차의 결론도 근거');
    assert.equal(proven('토큰 테스트를 모두 끝냈어요'), false);
    assert.equal(proven('통과'), false, '너무 짧다');
  });

  test('없는 회차 · 남은 일보다 앞선 회차는 근거가 아니다', () => {
    assert.equal(proven('토큰 테스트를 더했고 모두 통과', 10, 9), false);
    assert.equal(proven('토큰 테스트를 더했고 모두 통과', 13), false);
    assert.equal(proven('토큰 테스트를 더했고 모두 통과', 12), false);
  });
});

test('답 글에서 끝난 것만 읽는다', () => {
  const text = `\`\`\`json
{"items":[{"k":"k1","is":"끝남","turn":3,"quote":"했어요"},{"k":"k2","is":"모름"},
{"k":"k3","is":"없앰","turn":4,"quote":"지웠어요"},{"k":"x","is":"끝남","turn":1,"quote":"ㄱ"},
{"k":"k4","is":"끝남","turn":"5","quote":"ㄴ"},{"k":"k5","is":"끝남","turn":5}]}
\`\`\``;
  assert.deepEqual(SessionLeftAnswerInput.parse(text), [
    { at: 0, how: 'done', turn: 3, quote: '했어요' },
    { at: 2, how: 'gone', turn: 4, quote: '지웠어요' },
  ]);
  assert.throws(() => SessionLeftAnswerInput.parse('모르겠어요'), InvalidRequest);
});
