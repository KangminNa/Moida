import { randomUUID } from 'node:crypto';
import { open } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { LineagePlace } from './lineage-store';
import { ToolRefused } from './mcp-client';
import type { MoidaServer } from './moida-server';
import type { RunLog } from './redactor';

// Moda 세션 넣기 (S1c, docs/세션.md 5장). 세션 파일을 남기는 일(run.keep, Claude · Codex)이 끝나면
// 세션 키 자리의 CLI 세션 파일(본 세션 + 하위 에이전트)을 서버에 바이트 자리로 이어 넣는다.
// 러너 기기 토큰으로 보내고 task_id를 붙인다: 작업 토큰은 일이 끝나면 죽는다. 서버는 이 러너가 돌린 일인지 본다.
// 파일 키는 "<세션 키 자리 이름>/<자리 안 경로>"라 같은 대화의 다음 회차가 같은 파일을 이어 쓰면 같은 세션에 붙는다.
// 넣은 끝은 자리의 pushed.json에 적는다. 넣지 못해도 일은 실패시키지 않고 로그만 남긴다 (다음 회차에 이어 넣는다)
export class SessionUpload {
  /** 조각 하나 (서버의 SessionPushInput.CHUNK_MAX) */
  static readonly CHUNK = 256 * 1024;
  /** 자리가 어긋났을 때 서버의 끝에서 다시 보내는 횟수 */
  private static readonly REALIGN_MAX = 2;

  constructor(
    private readonly server: MoidaServer,
    private readonly log: RunLog,
  ) {}

  /** cliSession의 파일들을 넣는다. 오류는 삼키고 로그만 */
  async push(place: LineagePlace, cliSession: string, taskId: string): Promise<void> {
    for (const path of await place.sessionFiles(cliSession)) {
      const fileKey = `${basename(place.root)}/${path}`;
      await this.pushFile(place, join(place.root, path), fileKey, taskId).catch((error: Error) =>
        this.log.info(`${taskId}: 세션 파일을 서버에 넣지 못했어요 (${fileKey}): ${error.message}`),
      );
    }
  }

  private async pushFile(
    place: LineagePlace,
    path: string,
    fileKey: string,
    taskId: string,
  ): Promise<void> {
    const file = await open(path, 'r');
    try {
      const size = (await file.stat()).size;
      let from = await place.pushedTo(fileKey);
      if (from > size) from = 0; // 파일이 새로 쓰였다: 서버가 겹침 · 틈으로 알려 준다
      let realign = 0;
      const { tool } = place.sessions;
      while (from < size) {
        const data = Buffer.alloc(Math.min(SessionUpload.CHUNK, size - from));
        const { bytesRead } = await file.read(data, 0, data.length, from);
        if (bytesRead === 0) break;
        const chunk = data.subarray(0, bytesRead);
        const sent = await this.server
          .pushSession({
            requestId: randomUUID(),
            tool,
            fileKey,
            fromByte: from,
            data: chunk,
            taskId,
          })
          .catch((error: unknown) => SessionUpload.expectedOf(error));
        if (sent === from) throw new Error('서버가 조각을 받지 않았어요');
        // 서버가 받은 끝이 다르다 (pushed.json을 잃었거나 다른 실행이 먼저 넣음): 그 자리부터
        if (sent < from || sent > from + chunk.length) realign++;
        if (realign > SessionUpload.REALIGN_MAX) throw new Error('서버와 자리가 계속 어긋나요');
        from = Math.min(sent, size);
        await place.markPushed(fileKey, from);
      }
    } finally {
      await file.close();
    }
  }

  /** 자리가 어긋난 거절(session_gap)이면 서버가 받은 끝. 그 밖은 그대로 던진다 */
  private static expectedOf(error: unknown): number {
    if (error instanceof ToolRefused) {
      const expected = error.detail.field('expected');
      if (typeof expected === 'number' && Number.isSafeInteger(expected) && expected >= 0)
        return expected;
    }
    throw error;
  }
}
