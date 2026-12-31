import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';

// 앱 입력 칸에 글 파일 붙이기 (app/paste.js): 화면 없이 칸과 사건을 흉내 낸다
class Field {
  value = '';
  selectionStart = 0;
  selectionEnd = 0;
  readonly on: Record<string, (e: unknown) => void> = {};
  inputs = 0;
  addEventListener(name: string, run: (e: unknown) => void) {
    this.on[name] = run;
  }
  setRangeText(text: string, from: number, to: number) {
    this.value = this.value.slice(0, from) + text + this.value.slice(to);
    this.selectionStart = this.selectionEnd = from + text.length;
  }
  dispatchEvent() {
    this.inputs++;
  }
}

function field(): { box: Field; said: string[]; pics: string[] } {
  const box = new Field();
  const said: string[] = [];
  const scope = vm.createContext({ TextDecoder, Uint8Array, Event });
  for (const name of ['photos.js', 'paste.js'])
    vm.runInContext(readFileSync(join(__dirname, '../app', name), 'utf8'), scope);
  const pics: string[] = [];
  (scope.pasteOn as (f: Field, say: (why: string) => void, take: (p: File[]) => string) => void)(
    box,
    (why) => said.push(why),
    (photos) => {
      pics.push(...photos.map((p) => p.name));
      return '';
    },
  );
  return { box, said, pics };
}

async function paste(box: Field, files: File[], text = ''): Promise<boolean> {
  let stopped = false;
  box.on.paste?.({
    clipboardData: { files, getData: () => text },
    preventDefault: () => {
      stopped = true;
    },
  });
  await new Promise((done) => setTimeout(done, 20));
  return stopped;
}

test('복사한 md 파일은 이름이 아니라 내용이 커서 자리에 들어간다', async () => {
  const { box, said } = field();
  box.value = '올려줘: ';
  box.selectionStart = box.selectionEnd = box.value.length;
  assert.equal(await paste(box, [new File(['# 제목\n\n본문'], '글.md')], '글.md'), true);
  assert.equal(box.value, '올려줘: # 제목\n\n본문');
  assert.equal(box.inputs, 1);
  assert.deepEqual(said, ['']);
});

test('EUC-KR 글도 깨지지 않고, 사진은 글이 아니라 사진으로 간다', async () => {
  const { box, said, pics } = field();
  await paste(box, [new File([new Uint8Array([0xc7, 0xd1, 0xb1, 0xdb])], '옛글.txt')]);
  assert.equal(box.value, '한글');
  await paste(box, [new File(['x'], '화면.png', { type: 'image/png' })]);
  assert.deepEqual([pics, said.at(-1), box.value], [['화면.png'], '', '한글']);
  await paste(box, [new File(['x'], '묶음.zip')]);
  assert.match(String(said.at(-1)), /글 파일/);
  assert.equal(box.value, '한글');
});

test('들어가는 글은 브라우저에 맡기고, 넘치는 글은 자르지 않고 까닭을 알린다', async () => {
  const { box, said } = field();
  assert.equal(await paste(box, [], '가'.repeat(8000)), false);
  assert.equal(await paste(box, [], '가'.repeat(8001)), true);
  assert.equal(box.value, '');
  assert.match(String(said.at(-1)), /8,000자까지예요 .*8,001자/);
});
