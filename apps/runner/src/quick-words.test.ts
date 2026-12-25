import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QuickWords } from './quick-words';

// 바로 실행의 정해 둔 말 (2026-12-25, docs/허브.md 5e장): 문장 전체가 맞을 때만 고른다
const told = (text: string, os = 'macos') => {
  const word = QuickWords.match(text);
  const args = word?.args(os);
  return word && args ? `${word.name} ${Object.values(args).join(' ')}` : null;
};

test('앱 열기: 말하는 법이 달라도 같은 앱, 이름은 OS마다', () => {
  for (const text of [
    '크롬 열어줘',
    ' 크롬을  켜줘! ',
    '크롬 좀 띄워 주세요.',
    '크롬 실행해줘',
    '크롬 실행',
    '크롬 브라우저 열어',
    'open chrome',
    'Chrome 열어줘',
  ])
    assert.equal(told(text), 'app_open Google Chrome', text);
  assert.equal(told('크롬 열어줘', 'windows'), 'app_open chrome');
  assert.equal(told('카톡 켜줘', 'windows'), 'app_open KakaoTalk');
  assert.equal(told('노션 앱을 열어줘'), 'app_open Notion');
});

test('주소 열기: https를 붙이고 그 OS의 크롬으로', () => {
  assert.equal(told('github.com 열어줘'), 'web_open https://github.com Google Chrome');
  assert.equal(told('GitHub.com을 열어줘', 'windows'), 'web_open https://github.com chrome');
  assert.equal(
    told('https://www.naver.com/a?b=C 열어줘'),
    'web_open https://www.naver.com/a?b=C Google Chrome',
  );
});

test('폴더 보기: 다운로드 · 문서 · 바탕화면만', () => {
  assert.equal(told('다운로드 폴더 보여줘'), 'folder_list ~/Downloads');
  assert.equal(told('내 문서 폴더에 뭐 있어?'), 'folder_list ~/Documents');
  assert.equal(told('바탕 화면 폴더 목록', 'linux'), 'folder_list ~/Desktop');
});

test('비슷하지만 하면 안 되는 말 · 모르는 이름은 고르지 않는다', () => {
  for (const text of [
    '크롬 열고 메일 확인해줘',
    '크롬 열고 카톡 켜줘',
    '크롬이랑 슬랙 열어줘',
    '크롬 열지 마',
    '크롬 열지 말아줘',
    '크롬 열어도 돼?',
    '크롬 열었어?',
    '크롬 닫아줘',
    '크롬으로 github.com 열어줘',
    '메일 오면 크롬 열어줘',
    '카톡 열어줘\n그리고 안녕이라고 보내줘',
    '보고서.pdf 열어줘',
    'readme.md 열어줘',
    'file:///etc/passwd 열어줘',
    'javascript:alert(1) 열어줘',
    'user@github.com 열어줘',
    'constructor 열어줘',
    '터미널 열어줘',
    '문서 열어줘',
    '회사 폴더 보여줘',
    'constructor 폴더 보여줘',
    '다운로드 폴더 지워줘',
    '다운로드 폴더 보여주지 마',
    '',
  ])
    assert.equal(told(text), null, text);
});

test('그 OS에 없는 앱 · 모르는 OS면 값이 없다', () => {
  assert.equal(told('사파리 열어줘', 'windows'), null);
  assert.equal(told('메모장 열어줘', 'macos'), null);
  assert.equal(told('크롬 열어줘', 'linux'), null);
  assert.equal(told('크롬 열어줘', ''), null);
});
