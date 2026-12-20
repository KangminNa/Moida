import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickComputer, readSlash } from './work-slash.ts';

test('빗금 명령: new · pc · model · stop · pause, 모르는 것은 Moda에게', () => {
  assert.deepEqual(readSlash('/new'), { cmd: 'new', text: '' });
  assert.deepEqual(readSlash('/new 엑셀 정리해줘\n둘째 줄'), {
    cmd: 'new',
    text: '엑셀 정리해줘\n둘째 줄',
  });
  assert.deepEqual(readSlash(' /pc 회사 노트북 '), { cmd: 'pc', name: '회사 노트북' });
  assert.deepEqual(readSlash('/model FAST'), { cmd: 'model', tier: 'fast' });
  assert.deepEqual(readSlash('/model'), { cmd: 'model', tier: null });
  assert.deepEqual(readSlash('/stop'), { cmd: 'stop' });
  assert.deepEqual(readSlash('/pause'), { cmd: 'pause' });
  assert.equal(readSlash('/stop 그거 말고'), null);
  assert.equal(readSlash('/usr/bin 열어줘'), null);
  assert.equal(readSlash('그냥 말'), null);
});

test('/pc 이름으로 컴퓨터 고르기: 서버 · 같은 이름 · 앞이 같은 하나, 겹치면 못 고름', () => {
  const hubs = [
    { id: 'a', name: '회사 노트북' },
    { id: 'b', name: '집 PC' },
    { id: 'c', name: '집 맥' },
  ];
  assert.equal(pickComputer('서버', hubs), 'server');
  assert.equal(pickComputer('Server', hubs), 'server');
  assert.equal(pickComputer('회사', hubs), 'a');
  assert.equal(pickComputer('집 pc', hubs), 'b');
  assert.equal(pickComputer('집', hubs), undefined);
  assert.equal(pickComputer('', hubs), undefined);
});

test('/cd 경로로 작업 폴더 (L1): 경로는 그대로, - 면 빼기, 빈 것은 명령이 아니다', () => {
  assert.deepEqual(readSlash('/cd /Users/me/code/app'), { cmd: 'cd', path: '/Users/me/code/app' });
  assert.deepEqual(readSlash('/cd C:\\work\\site'), { cmd: 'cd', path: 'C:\\work\\site' });
  assert.deepEqual(readSlash('/cd -'), { cmd: 'cd', path: null });
  assert.equal(readSlash('/cd'), null);
});
