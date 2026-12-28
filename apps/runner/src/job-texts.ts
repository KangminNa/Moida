import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Job } from './job';
import type { JobWorkspace } from './job-workspace';
import { MaterialDownloader } from './material-downloader';
import type { MoidaServer } from './moida-server';
import { RunEvent } from './progress';
import type { PromptValues } from './prompt-pack';

// 대화에 넣은 글 파일 받기 (2026-12-28, docs/task모듈.md). 사진(JobPhotos)과 같은 길로 작업 폴더의 texts/에 받는다.
// 파일을 여는 엔진(Claude)에는 경로를, 셸도 읽는 도구도 없는 엔진(Codex)에는 지시문에 내용을 싣는다.
// 덤이라 받지 못해도 일은 이어 가고, 지시문에는 받지 못한 파일로 적는다.
export class JobTexts {
  /** 파일 하나의 한도 (웹이 글 파일을 넣을 때와 같다) */
  static readonly MAX_BYTES = 2 * 1024 * 1024;
  static readonly FOLDER = 'texts';
  /** 지시문에 싣는 글자 (파일마다). 넘으면 앞부분만 싣고 잘렸다고 적는다 */
  static readonly INLINE_MAX = 60_000;

  private readonly downloader: MaterialDownloader;

  constructor(
    private readonly job: Job,
    server: MoidaServer,
    serverUrl: string,
    /** AI가 받은 파일을 스스로 여는가 */
    private readonly opens: boolean,
  ) {
    this.downloader = new MaterialDownloader(server, serverUrl, JobTexts.MAX_BYTES);
  }

  /** 글 파일마다 지시문 틀 ref의 자리. 받지 못한 것은 textMissed */
  async receive(
    workspace: JobWorkspace,
    until: AbortSignal,
    note: (event: RunEvent) => void,
  ): Promise<ReadonlyMap<string, PromptValues>> {
    const got = new Map<string, PromptValues>();
    const { texts } = this.job.refs;
    if (texts.size === 0) return got;
    const dir = join(workspace.workDir, JobTexts.FOLDER);
    await mkdir(dir, { mode: 0o700 });
    for (const [id, title] of texts) {
      try {
        const file = await this.downloader.download(this.job.taskId, id, dir, until);
        got.set(id, await this.fields(join(dir, file.name)));
        note(new RunEvent(RunEvent.READ, `글 파일을 받았어요 (${title})`, 0));
      } catch (error) {
        got.set(id, { textMissed: true });
        const why = until.aborted ? '시간 안에 받지 못했어요' : (error as Error).message;
        note(new RunEvent(RunEvent.ERROR, `글 파일을 받지 못했어요 (${title}): ${why}`, 0));
      }
    }
    return got;
  }

  private async fields(path: string): Promise<PromptValues> {
    if (this.opens) return { textPath: path };
    const body = await readFile(path, 'utf8');
    return {
      textBody: body.slice(0, JobTexts.INLINE_MAX) || '(빈 파일)',
      textCut: body.length > JobTexts.INLINE_MAX,
    };
  }
}
