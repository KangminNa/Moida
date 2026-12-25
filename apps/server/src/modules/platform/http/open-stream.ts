import { StreamableFile } from '@nestjs/common';
import type { EventStream } from '../base/event-stream';
import { watchAccess } from '../base/still-allowed';
import type { HttpRequest, HttpResponse } from './http-types';

/**
 * 흘려보내기를 SSE 응답으로 연다. 압축 · 앞단 버퍼가 모아 두지 않게 no-transform (API설계 6장).
 * 받는 쪽이 끊거나 연 사람의 로그인이 끝나면 멈춘다: 브라우저는 다시 이으며 누구인지 확인받는다
 */
export function openStream(
  stream: EventStream,
  request: HttpRequest,
  res: HttpResponse,
): StreamableFile {
  res.setHeader('Cache-Control', 'no-store, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  const events = stream.readable();
  const stop = request.still ? watchAccess(request.still, () => events.destroy()) : () => {};
  res.on('close', () => {
    stop();
    events.destroy();
  });
  return new StreamableFile(events, { type: 'text/event-stream; charset=utf-8' });
}
