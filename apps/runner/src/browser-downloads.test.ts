import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { BrowserDownloads } from './browser-downloads';
import { SeenDownload } from './cdp-downloads';

// 내려받은 파일 고르기 (검색 S8 (b)): 형식 · 개수 · 이름
describe('BrowserDownloads', () => {
  test('그림 · PDF · 표 · 문서 · zip만, 10개까지 고르고 이름이 겹치면 번호를 붙인다', () => {
    const seen = [
      new SeenDownload('g-1', '보고서.pdf', 'completed'),
      new SeenDownload('g-2', '보고서.pdf', 'completed'),
      new SeenDownload('g-3', 'setup.exe', 'completed'),
      new SeenDownload('g-4', '../../etc/passwd.txt', 'completed'),
      new SeenDownload('../x', 'a.pdf', 'completed'),
      ...Array.from(
        { length: 10 },
        (_, i) => new SeenDownload(`h-${i}`, `표${i}.csv`, 'completed'),
      ),
    ];
    const picks = BrowserDownloads.pick(seen);
    assert.deepEqual(
      picks.slice(0, 5).map((p) => [p.name, p.skip]),
      [
        ['보고서.pdf', null],
        ['보고서 (2).pdf', null],
        ['setup.exe', '그림 · PDF · 글 · 표 · 문서 · zip만 올려요'],
        ['_.._etc_passwd.txt', null],
        ['a.pdf', '알 수 없는 내려받기예요'],
      ],
    );
    assert.equal(picks.filter((p) => p.skip === null).length, BrowserDownloads.FILES_MAX);
    assert.equal(picks.at(-1)?.skip, '일 하나에 10개까지예요');
  });

  test('이름 없는 파일 · 숨김 이름도 결과물 이름 규칙에 맞춘다', () => {
    assert.equal(BrowserDownloads.nameOf('', new Set()), 'download');
    assert.equal(BrowserDownloads.nameOf('.hidden.pdf', new Set()), 'hidden.pdf');
  });
});
