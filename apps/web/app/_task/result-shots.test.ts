import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shotLabel, splitShots } from './result-shots.ts';

// 결과 화면 (2026-11-29): 찍은 그림(shot)은 결과물 목록과 따로, 데스크톱 → 폰 순서로
test('찍은 그림은 결과물에서 빼서 데스크톱 → 폰 순서로 모은다', () => {
  const outputs = [
    { name: '결과화면-폰.png', shot: true },
    { name: 'index.html', shot: false },
    { name: '결과화면-데스크톱.png', shot: true },
    // 옛 러너가 결과물로 올린 같은 이름은 결과물 그대로 (shot이 아니다)
    { name: '결과화면-폰.png', shot: false },
  ];
  const { shots, rest } = splitShots(outputs);
  assert.deepEqual(
    shots.map((o) => o.name),
    ['결과화면-데스크톱.png', '결과화면-폰.png'],
  );
  assert.deepEqual(
    rest.map((o) => o.name),
    ['index.html', '결과화면-폰.png'],
  );
  assert.equal(shotLabel('결과화면-데스크톱.png'), '데스크톱');
  assert.equal(shotLabel('기타.png'), '기타.png');
});
