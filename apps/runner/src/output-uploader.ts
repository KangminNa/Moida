import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { AgentUser } from './agent-user';
import { pause } from './backoff';
import { ServerUnreachable, ToolRefused } from './mcp-client';
import type { MoidaServer } from './moida-server';
import { OutputBatch, type OutputFile } from './output-batch';
import { RunEvent } from './progress';
import { ResultShots } from './result-shots';
import type { RunRef } from './run-ref';

/** 서버가 이 파일을 받지 않음 (이름 · 한도 · 내용). 그 파일만 빼고 이어 간다 */
export class OutputRejected extends Error {}

// 결과물 하나 올리기: begin_upload로 표를 받고, 표의 주소에 파일을 흘려 보낸다 (MCP로 보내지 않는다: JSON 한도 512KB).
// 닿지 못하거나 서버가 잠시 답하지 못하면(5xx · 표가 끝남) 표를 새로 받아 다시 보낸다. 같은 실행 · 같은 이름은 서버에서 한 줄이라
// 응답을 잃고 다시 보내도 결과물은 하나다.
export class OutputUploader {
  private static readonly TRIES = 4;
  private static readonly FIRST_WAIT_MS = 1_000;
  /** 파일 하나를 보내는 데 쓰는 시간의 끝 (표가 10분이라 그보다 오래 매달리지 않는다) */
  private static readonly SEND_MS = 10 * 60_000;

  constructor(
    private readonly server: MoidaServer,
    private readonly serverUrl: string,
  ) {}

  /**
   * outputs 폴더의 파일을 모아 올린다. 뺀 파일은 실행 기록에 남기고 이어 간다 (JobRun에서 옮김, 2026-11-29).
   * 올린 수, 끝내 서버에 닿지 못하면 그 이유
   */
  async ship(
    run: RunRef,
    place: { outputsDir: string; outputsStage: string | null; user: AgentUser | null },
    signal: AbortSignal,
    note: (event: RunEvent) => void,
  ): Promise<number | string> {
    const batch = await OutputBatch.collect(
      place.outputsDir,
      place.outputsStage,
      place.user,
      signal,
    );
    for (const line of batch.skipped)
      note(new RunEvent(RunEvent.ERROR, `결과물에서 뺐어요: ${line}`, 0));
    if (batch.files.length === 0) return 0;
    const sent = await this.uploadAll(run, batch.files, signal, note);
    if (typeof sent === 'number' && sent > 0)
      note(new RunEvent(RunEvent.WRITE, `결과물 ${sent}개를 올렸어요`, 0));
    return sent;
  }

  /**
   * 러너가 찍은 결과 화면(작업 자리의 .moida/shots, ResultShots)을 결과 화면으로 올린다 (2026-11-29).
   * 결과물 폴더 밖이라 페이지 · 앱 코드 묶음에 섞이지 않고, 서버는 결과 카드 · 작업 상세에만 싣는다.
   * 찍지 않았으면 아무것도 하지 않는다. 올리지 못해도 일은 실패로 끝내지 않는다 (만든 결과물은 이미 올렸다)
   */
  async shipShots(
    run: RunRef,
    place: { workDir: string; outputsStage: string | null; user: AgentUser | null },
    signal: AbortSignal,
    note: (event: RunEvent) => void,
  ): Promise<number> {
    const dir = join(place.workDir, ResultShots.DIR);
    const stage = place.outputsStage === null ? null : `${place.outputsStage}-shots`;
    const batch = await OutputBatch.collect(dir, stage, place.user, signal);
    const files = batch.files.flatMap((f) => {
      const name = ResultShots.cardName(f.name);
      return name ? [f.asShot(name)] : [];
    });
    if (files.length === 0) return 0;
    const sent = await this.uploadAll(run, files, signal, note);
    if (typeof sent === 'string') {
      note(new RunEvent(RunEvent.ERROR, `결과 화면을 올리지 못했어요: ${sent}`, 0));
      return 0;
    }
    if (sent > 0) note(new RunEvent(RunEvent.WRITE, `결과 화면 ${sent}장을 올렸어요`, 0));
    return sent;
  }

  /**
   * 파일들을 차례로 올린다. 서버가 받지 않은 파일은 실행 기록에 남기고 이어 간다.
   * 올린 수, 끝내 서버에 닿지 못하면 그 이유 (만든 파일을 잃은 채 done이 되지 않게 부른 쪽이 실패로 끝낸다)
   */
  async uploadAll(
    run: RunRef,
    files: readonly OutputFile[],
    signal: AbortSignal,
    note: (event: RunEvent) => void,
  ): Promise<number | string> {
    let sent = 0;
    for (const file of files) {
      try {
        await this.upload(run, file, signal);
        sent++;
      } catch (error) {
        if (signal.aborted) return sent;
        if (!(error instanceof OutputRejected))
          return `결과물을 올리지 못했어요 (${file.name}): ${(error as Error).message}`;
        const why = `결과물을 서버가 받지 않았어요: ${file.name}: ${error.message}`;
        note(new RunEvent(RunEvent.ERROR, why, 0));
      }
    }
    return sent;
  }

  async upload(run: RunRef, file: OutputFile, signal?: AbortSignal): Promise<void> {
    let wait = OutputUploader.FIRST_WAIT_MS;
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.once(run, file, signal);
      } catch (error) {
        if (error instanceof ToolRefused) throw new OutputRejected(error.message);
        if (error instanceof OutputRejected || attempt >= OutputUploader.TRIES || signal?.aborted)
          throw error;
        await pause(wait, signal);
        wait *= 2;
      }
    }
  }

  private async once(run: RunRef, file: OutputFile, signal?: AbortSignal): Promise<void> {
    const ticket = await this.server.beginUpload(run, file);
    let res: Response;
    try {
      res = await fetch(new URL(ticket.path, this.serverUrl), {
        method: 'PUT',
        headers: {
          [ticket.header]: ticket.token,
          'content-type': 'application/octet-stream',
          'content-length': String(file.size),
        },
        body: Readable.toWeb(await file.open()) as ReadableStream,
        duplex: 'half',
        signal: AbortSignal.any([
          AbortSignal.timeout(OutputUploader.SEND_MS),
          ...(signal ? [signal] : []),
        ]),
      } as RequestInit);
    } catch (error) {
      throw new ServerUnreachable(`결과물을 보내지 못했어요: ${(error as Error).message}`);
    }
    if (res.ok) return;
    const message = await OutputUploader.messageOf(res);
    // 표가 끝났거나(403) 서버가 잠시 답하지 못함: 표를 새로 받아 다시
    if (res.status === 403 || res.status >= 500) throw new ServerUnreachable(message);
    throw new OutputRejected(message);
  }

  private static async messageOf(res: Response): Promise<string> {
    const text = await res.text().catch(() => '');
    try {
      const body = JSON.parse(text) as { message?: unknown };
      if (typeof body.message === 'string') return body.message;
    } catch {
      // JSON이 아닌 답
    }
    return `서버가 받지 않았어요 (${res.status})`;
  }
}
