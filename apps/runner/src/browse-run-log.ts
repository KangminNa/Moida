import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RunFiles } from './browser-run';
import { BrowserStop, BrowserStopProblem } from './browser-stop';
import { RunEvent } from './progress';

type Note = (event: RunEvent) => void;

// 사이트 일의 browser_run 기록 (2026-11-30, 브라우저 설계 1번 B단계). 도구 서버(BrowserRunServer)가 일의 자리에
// 멈춘 자리(run-stop.json)와 호출 기록(run-log.jsonl)을 쓴다. 일이 끝나면 BrowseStage가 기록을 진행 기록으로 올리고
// (코드 앞부분 · 결과 · 걸린 시간. 비밀값은 보고할 때 지운다), 멈춘 자리는 작업 폴더의 browser-stop.json이 없을 때 읽는다.
export class BrowseRunLog {
  /** 진행 기록에 싣는 코드의 길이 (한 줄) */
  private static readonly CODE_MAX = 300;
  /** 올리는 호출의 수 (나머지는 개수만) */
  private static readonly LINES_MAX = 40;

  /** 일의 자리 안의 두 파일 */
  static files(dir: string): RunFiles {
    return { stopFile: join(dir, 'run-stop.json'), logFile: join(dir, 'run-log.jsonl') };
  }

  /** 호출 기록을 진행 기록으로 (없으면 아무것도 하지 않는다) */
  static async ship(dir: string, note: Note): Promise<void> {
    const text = await readFile(BrowseRunLog.files(dir).logFile, 'utf8').catch(() => '');
    const lines = text.split('\n').filter((l) => l.trim() !== '');
    for (const line of lines.slice(0, BrowseRunLog.LINES_MAX)) {
      let call: { ms?: unknown; ok?: unknown; code?: unknown; error?: unknown; stop?: unknown };
      try {
        call = JSON.parse(line);
      } catch {
        continue;
      }
      const code = String(call.code ?? '')
        .replace(/\s+/g, ' ')
        .slice(0, BrowseRunLog.CODE_MAX);
      const took = `${Math.round(Number(call.ms ?? 0) / 100) / 10}초`;
      const how = call.stop ? '멈춤' : call.ok ? '됨' : `실패: ${String(call.error ?? '')}`;
      note(new RunEvent(RunEvent.WRITE, `browser_run (${took}, ${how}) ${code}`, 0));
    }
    if (lines.length > BrowseRunLog.LINES_MAX)
      note(
        new RunEvent(
          RunEvent.WRITE,
          `browser_run ${lines.length - BrowseRunLog.LINES_MAX}번 더`,
          0,
        ),
      );
  }

  /** 멈춘 자리: 작업 폴더의 browser-stop.json, 없으면 browser_run이 쓴 것. 모양이 틀리면 BrowserStopProblem */
  static async stop(workDir: string, dir: string | null): Promise<BrowserStop | null> {
    const written = await BrowserStop.read(join(workDir, BrowserStop.FILE));
    if (written !== null || dir === null) return written;
    return BrowserStop.read(BrowseRunLog.files(dir).stopFile);
  }

  /** 멈춘 자리를 읽는다. 모양이 틀리면 그 까닭 (실패로 끝낼 글) */
  static async stopOrProblem(
    workDir: string,
    dir: string | null,
  ): Promise<BrowserStop | null | { problem: string }> {
    try {
      return await BrowseRunLog.stop(workDir, dir);
    } catch (error) {
      if (error instanceof BrowserStopProblem) return { problem: error.message };
      throw error;
    }
  }
}
