import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { MaterialDownloader } from './material-downloader';
import type { MoidaServer } from './moida-server';
import { RunEvent } from './progress';
import type { PromptPack } from './prompt-pack';

/** 고른 시안과 그 그림 (next_jobs의 work_item: design_output_id · design_desktop_id · design_phone_id) */
export class PickedDesign {
  constructor(
    readonly html: string,
    readonly desktop: string | null,
    readonly phone: string | null,
  ) {}
}

// 코드 칸에 일감이 고른 시안을 내려 둔다 (K3b-1, docs/코드작업.md). AI를 띄우기 전에 러너가 받아
// inputs/handoff/시안/(index.html · 데스크톱.png · 폰.png)에 두고, handOver가 agent에게 넘긴다.
// 읽기만 하는 자료라 AI가 고친 것은 저장소의 변경에 들어가지 않는다. 받지 못한 파일은 건너뛰고 지시문에 적는다.
// 작업장에서 넘겨받은 버전(room.received)은 2026-12-16에 작업장과 함께 지웠다
export class HandoffInputs {
  static readonly BYTES_MAX = 300 * 1024 * 1024;
  static readonly DIR = 'handoff';
  static readonly DESIGN = '시안';

  private used = 0;
  private readonly skipped: string[] = [];
  private designLine: string | null = null;

  private constructor(readonly dir: string) {}

  /** 고른 시안을 받는다. 받을 것이 없으면 null (단락도 없다) */
  static async fetch(input: {
    inputs: () => Promise<string>;
    design: PickedDesign | null;
    taskId: string;
    server: MoidaServer | null;
    serverUrl: string;
    signal: AbortSignal;
    note: (event: RunEvent) => void;
  }): Promise<HandoffInputs | null> {
    if (input.server === null || input.design === null) return null;
    const dir = join(await input.inputs(), HandoffInputs.DIR);
    await mkdir(dir, { mode: 0o700 });
    const got = new HandoffInputs(dir);
    input.note(new RunEvent(RunEvent.READ, '고른 시안을 받아요', 0));
    await got.design(input.design, input.server, input.serverUrl, input.taskId, input.signal);
    input.note(
      new RunEvent(
        RunEvent.RESULT,
        `시안을 받았어요 (${Math.ceil(got.used / 1024 / 1024)}MB, 건너뜀 ${got.skipped.length})`,
        0,
      ),
    );
    return got;
  }

  /** 지시문 단락 (틀 handoff-files) */
  brief(prompts: PromptPack): string {
    return prompts.fill('handoff-files', {
      dir: this.dir,
      design: this.designLine,
      skipped: this.skipped.length === 0 ? null : this.skipped.map((s) => `- ${s}`).join('\n'),
    });
  }

  private async design(
    picked: PickedDesign,
    server: MoidaServer,
    serverUrl: string,
    taskId: string,
    signal: AbortSignal,
  ): Promise<void> {
    const dir = join(this.dir, HandoffInputs.DESIGN);
    await mkdir(dir, { mode: 0o700 });
    const left = Math.max(0, HandoffInputs.BYTES_MAX - this.used);
    const downloader = new MaterialDownloader(server, serverUrl, left);
    const names: string[] = [];
    const wanted: [string | null, string][] = [
      [picked.html, 'index.html'],
      [picked.desktop, '데스크톱.png'],
      [picked.phone, '폰.png'],
    ];
    for (const [id, name] of wanted) {
      if (id === null) continue;
      try {
        const file = await downloader.download(taskId, id, dir, signal, name);
        this.used += file.size;
        names.push(file.name);
      } catch (error) {
        if (signal.aborted) throw error;
        this.skipped.push(`시안의 ${name}: ${(error as Error).message}`);
      }
    }
    if (names.length > 0) this.designLine = `${HandoffInputs.DESIGN}/: ${names.join(' · ')}`;
  }
}
