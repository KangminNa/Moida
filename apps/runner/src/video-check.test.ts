import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { VideoCheck } from './video-check';

// 만든 영상의 검사: ffprobe의 답으로 떨어짐 · 보기 검사를 가른다 (ffprobe는 부르지 않는다)
const report = (stream: Record<string, unknown>, duration = '4.0') =>
  JSON.stringify({ streams: [stream, { codec_type: 'audio' }], format: { duration } });

describe('VideoCheck', () => {
  test('영상 파일 이름만 고른다', () => {
    assert.deepEqual(VideoCheck.videos(['a.mp4', 'b.WEBM', 'c.png', 'mp4']), ['a.mp4', 'b.WEBM']);
  });

  test('브라우저가 트는 모양이면 통과 하나', () => {
    const checks = VideoCheck.judge(
      'a.mp4',
      report({
        codec_type: 'video',
        codec_name: 'h264',
        pix_fmt: 'yuv420p',
        width: 1280,
        height: 720,
      }),
    );
    assert.deepEqual(
      checks.map((c) => [c.ok, c.advisory]),
      [[true, false]],
    );
    assert.match(checks[0]?.how ?? '', /1280x720 · h264/);
  });

  test('열지 못함 · 화면 없음 · 길이 없음은 떨어짐', () => {
    assert.equal(VideoCheck.judge('a.mp4', null)[0]?.ok, false);
    const silent = JSON.stringify({
      streams: [{ codec_type: 'audio' }],
      format: { duration: '3' },
    });
    assert.equal(VideoCheck.judge('a.mp4', silent)[0]?.how, '화면 없음');
    const empty = report(
      { codec_type: 'video', codec_name: 'h264', pix_fmt: 'yuv420p', width: 2, height: 2 },
      '0',
    );
    assert.equal(VideoCheck.judge('a.mp4', empty)[0]?.how, '길이 없음');
  });

  test('코덱 · 화소 형식 · 홀수 크기는 보기 검사로만', () => {
    const checks = VideoCheck.judge(
      'a.mp4',
      report({
        codec_type: 'video',
        codec_name: 'mpeg4',
        pix_fmt: 'yuv444p',
        width: 1281,
        height: 720,
      }),
    );
    assert.deepEqual(
      checks.map((c) => [c.ok, c.advisory]),
      [
        [true, false],
        [false, true],
      ],
    );
    assert.match(checks[1]?.tail ?? '', /libx264[\s\S]*yuv420p[\s\S]*짝수/);
  });
});
