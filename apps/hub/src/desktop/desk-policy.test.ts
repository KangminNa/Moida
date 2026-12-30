import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DeskPolicy } from './desk-policy';

// 데스크톱 손의 규칙 (H4c): 막는 앱 · 묻는 키 · 묻는 이름

test('원격 데스크톱 · 가상 컴퓨터는 막는 앱이다', () => {
  for (const app of [
    'mstsc',
    'msrdc',
    'vmconnect',
    'TeamViewer',
    'AnyDesk',
    'Screen Sharing',
    'Microsoft Remote Desktop',
    'Windows App',
    'VirtualBoxVM',
    'VMware Fusion',
    'UTM',
  ])
    assert.equal(DeskPolicy.blocked(app), true, app);
  for (const app of ['notepad', 'Notes', 'excel', 'KakaoTalk'])
    assert.equal(DeskPolicy.blocked(app), false, app);
});

test('창 · 앱을 닫는 키는 묻는다 (저장하지 않은 것이 사라질 수 있다)', () => {
  for (const key of [
    'alt+f4',
    'cmd+q',
    'cmd+w',
    'cmd+shift+w',
    'cmd+option+q',
    'ctrl+w',
    'ctrl+f4',
  ])
    assert.equal(DeskPolicy.riskyKey(key), true, key);
  for (const key of ['ctrl+s', 'cmd+s', 'f4', 'q', 'w', 'alt+f', 'cmd+a', 'ctrl+shift+s', 'tab'])
    assert.equal(DeskPolicy.riskyKey(key), false, key);
});

test('버리기 · 제거 · 보내기 이름은 묻는다', () => {
  for (const name of [
    '저장 안 함',
    '저장하지 않음',
    '변경 내용 버리기',
    '제거',
    '초기화',
    "Don't Save",
    'Don’t Save',
    'Discard changes',
    'Uninstall',
    'Empty Trash',
    'Quit Notes',
    '보내기',
    'Delete',
    'Invite people',
    'Allow',
    '초대하기',
    '허용',
    '발송',
  ])
    assert.equal(DeskPolicy.riskyName(name), true, name);
  for (const name of ['저장', '취소', 'Save', 'Cancel', 'Format', '서식', '닫기'])
    assert.equal(DeskPolicy.riskyName(name), false, name);
});

test('답장 · 등록 단추는 글을 쓴 뒤에만 나가는 단추로 본다', () => {
  for (const name of ['Reply', '답장', '댓글 등록', '등록하기', '올리기', 'Share', '확인'])
    assert.equal(DeskPolicy.outgoing(name), true, name);
  for (const name of ['답장 3개', '등록 정보', 'Shared with me', '파일 추가', '확인되지 않은 메일'])
    assert.equal(DeskPolicy.outgoing(name), false, name);
});

test('굴리면 값이 바뀌는 역할', () => {
  assert.equal(DeskPolicy.scrollChanges('slider'), true);
  assert.equal(DeskPolicy.scrollChanges('combobox'), true);
  assert.equal(DeskPolicy.scrollChanges('list'), false);
  assert.equal(DeskPolicy.scrollChanges('window'), false);
});
