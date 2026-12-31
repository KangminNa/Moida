import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { AiProcess } from './ai-process';
import { ClaudeStream } from './claude-stream';
import { RunInbox, type Worded } from './run-inbox';

// 이어서 말하기 (2026-12-29): 일하는 중에 온 말을 한 번만 주고, 읽은 것만 알리고, 답이 나오면 입력을 닫는다

/** 받은 말과 닫힘만 적는 CLI */
class Mouth {
  readonly said: { text: string; uuid: string; photos?: readonly string[] }[] = [];
  open = true;

  say(text: string, uuid: string, photos?: readonly string[]): void {
    this.said.push({ text, uuid, ...(photos ? { photos } : {}) });
  }

  endInput(): void {
    this.open = false;
  }
}

const line = (value: object) => JSON.stringify(value);
const replay = (uuid = 'x') =>
  line({ type: 'user', uuid, isReplay: true, message: { role: 'user', content: '' } });
const result = (text = '답') => line({ type: 'result', subtype: 'success', result: text });

function started(prompted: number[] = []) {
  const inbox = new RunInbox(prompted);
  const mouth = new Mouth();
  const stream = new ClaudeStream();
  inbox.attach(mouth as unknown as AiProcess, ({ text }) => ({ text: `관리자: ${text}` }));
  const hear = (raw: string) => {
    stream.read(raw);
    inbox.follow(stream);
  };
  return { inbox, mouth, stream, hear };
}

describe('일하는 중에 온 말', () => {
  test('서버가 되풀이해 보내도 한 번만 주고, 읽은 뒤에만 알린다', () => {
    const { inbox, mouth, hear } = started();
    inbox.receive([{ n: 7, text: '파란색으로' }]);
    inbox.receive([{ n: 7, text: '파란색으로' }]);
    assert.deepEqual(
      mouth.said.map((s) => s.text),
      ['관리자: 파란색으로'],
    );
    assert.equal(inbox.idle, true, '주기만 한 것은 읽은 것이 아니다');
    hear(replay(mouth.said[0]?.uuid));
    assert.equal(inbox.idle, false);
    assert.deepEqual(inbox.takeRead(), [7]);
    assert.deepEqual(inbox.takeRead(), []);
  });

  test('지시문에 실린 말은 AI가 뜨면 읽은 것이고 다시 주지 않는다', () => {
    const { inbox, mouth, hear } = started([3]);
    inbox.receive([{ n: 3, text: '이미 실림' }]);
    assert.deepEqual(mouth.said, []);
    assert.deepEqual(inbox.takeRead(), [], '아직 뜨지 않았다');
    hear(line({ type: 'system', subtype: 'init' }));
    assert.deepEqual(inbox.takeRead(), [3]);
  });

  test('답이 나왔고 읽지 않은 말이 없으면 닫는다. 그 뒤에 온 말은 주지도 알리지도 않는다', () => {
    const { inbox, mouth, hear } = started();
    hear(replay('first'));
    hear(result());
    assert.equal(mouth.open, false);
    inbox.receive([{ n: 9, text: '늦은 말' }]);
    assert.deepEqual(mouth.said, []);
    assert.equal(inbox.idle, true);
  });

  test('답을 쓰는 사이 온 말은 닫지 않고 이어 답하게 하고, 두 답을 이어 붙인다', () => {
    const { inbox, mouth, stream, hear } = started();
    inbox.receive([{ n: 4, text: '표로도' }]);
    hear(result('첫 답'));
    assert.equal(mouth.open, true);
    hear(replay(mouth.said[0]?.uuid));
    assert.equal(mouth.open, true);
    hear(result('표'));
    assert.equal(mouth.open, false);
    assert.equal(stream.finalText, '첫 답\n\n표');
    assert.deepEqual(inbox.takeRead(), [4]);
  });

  test('답 뒤에도 읽지 않으면 기다리다 닫는다. 읽지 않은 말은 알리지 않는다', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { inbox, mouth, hear } = started();
    inbox.receive([{ n: 4, text: '표로도' }]);
    hear(result());
    t.mock.timers.tick(RunInbox.UNREAD_MS - 1);
    assert.equal(mouth.open, true);
    t.mock.timers.tick(1);
    assert.equal(mouth.open, false);
    assert.equal(inbox.idle, true);
  });

  test('AI가 뜨기 전에 온 말은 뜨면 주고, 끝나기 전에 주지 못한 말은 다시 띄울 때 준다', () => {
    const inbox = new RunInbox();
    inbox.receive([{ n: 1, text: '먼저' }]);
    const first = new Mouth();
    inbox.attach(first as unknown as AiProcess, ({ text }) => ({ text }));
    assert.equal(first.said.length, 1);
    inbox.detach();
    inbox.receive([{ n: 2, text: '검사 도중' }]);
    const second = new Mouth();
    inbox.attach(second as unknown as AiProcess, ({ text }) => ({ text }));
    assert.deepEqual(
      second.said.map((s) => s.text),
      ['검사 도중'],
    );
  });

  test('듣지 못하는 CLI에는 주지 않고 알리지도 않는다', () => {
    const inbox = new RunInbox();
    const deaf = new Mouth();
    deaf.open = false;
    inbox.attach(deaf as unknown as AiProcess, ({ text }) => ({ text }));
    inbox.receive([{ n: 1, text: '말' }]);
    assert.deepEqual(deaf.said, []);
    assert.equal(inbox.idle, true);
  });

  test('사진이 있는 말은 받을 때까지 기다리고, 뒤에 온 말은 보낸 차례대로 그 뒤에 준다', async () => {
    const inbox = new RunInbox();
    const mouth = new Mouth();
    const stream = new ClaudeStream();
    let got: (path: string) => void = () => {};
    inbox.attach(mouth as unknown as AiProcess, ({ text, photos }) =>
      photos
        ? new Promise<Worded>((done) => {
            got = (path) => done({ text, photos: [path] });
          })
        : { text },
    );
    inbox.receive([{ n: 1, text: '이 화면', photos: [{ id: 'a', title: '화면.png' }] }]);
    inbox.receive([{ n: 2, text: '고쳐 줘' }]);
    assert.equal(mouth.said.length, 0, '사진을 받는 중');
    stream.read(result('첫 답'));
    inbox.follow(stream);
    assert.equal(mouth.open, true, '받는 중인 말이 있으면 닫지 않는다');
    got('/work/photos/photo-1.png');
    await new Promise((done) => setImmediate(done));
    assert.deepEqual(
      mouth.said.map((s) => [s.text, s.photos]),
      [
        ['이 화면', ['/work/photos/photo-1.png']],
        ['고쳐 줘', undefined],
      ],
    );
    inbox.detach();
  });
});
