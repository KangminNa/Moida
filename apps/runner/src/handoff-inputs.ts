import { createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Json } from './json';
import { MaterialDownloader, MaterialGone } from './material-downloader';
import { McpClient, ServerUnreachable, ToolRefused } from './mcp-client';
import type { MoidaServer } from './moida-server';
import { RunEvent } from './progress';
import type { PromptPack } from './prompt-pack';

/** 넘겨받은 버전의 파일 하나 (room.received[].files, 서버 HandoffFiles) */
export class ReceivedFile {
  constructor(
    /** main · source · body · page-N */
    readonly part: string,
    readonly name: string,
    /** 모르면 null (카드뉴스의 장) */
    readonly bytes: number | null,
  ) {}
}

/** 앞 작업에서 넘겨받은 버전 하나 (next_jobs의 room.received, docs/작업장.md 18.5) */
export class ReceivedVersion {
  constructor(
    readonly versionId: string,
    readonly title: string,
    readonly n: number,
    readonly files: readonly ReceivedFile[],
  ) {}

  static from(r: Json): ReceivedVersion {
    const version = r.child('version');
    return new ReceivedVersion(
      version.optionalText('id') ?? '',
      r.child('item').optionalText('title') ?? '',
      version.optionalNumber('n') ?? 0,
      r
        .list('files')
        .map(
          (f) =>
            new ReceivedFile(
              f.optionalText('part') ?? '',
              f.optionalText('name') ?? '',
              f.optionalNumber('bytes'),
            ),
        )
        .filter((f) => f.part !== ''),
    );
  }
}

/** 고른 시안과 그 그림 (next_jobs의 work_item: design_output_id · design_desktop_id · design_phone_id) */
export class PickedDesign {
  constructor(
    readonly html: string,
    readonly desktop: string | null,
    readonly phone: string | null,
  ) {}
}

// 코드 칸에 넘겨받은 것을 내려 둔다 (K3b-1, docs/작업장.md 18.6 · 코드작업.md). AI를 띄우기 전에 러너가 받아
// inputs/handoff/에 두고, handOver가 agent에게 넘긴다. 읽기만 하는 자료라 AI가 고친 것은 저장소의 변경에 들어가지 않는다.
//   시안/                       일감이 고른 시안 (index.html · 데스크톱.png · 폰.png), begin_download(기기 토큰)
//   <n>-<결과물 이름>-v<버전>/   받은 버전마다 (최근 10개), room_download_begin(작업 토큰) → 표로 받기
// 한도는 모두 합쳐 300MB: 넘칠 파일(대개 .penpot 묶음)은 건너뛰고 지시문에 적는다. 받지 못한 파일도 건너뛰고 이어 간다
export class HandoffInputs {
  static readonly VERSIONS_MAX = 10;
  static readonly BYTES_MAX = 300 * 1024 * 1024;
  static readonly DIR = 'handoff';
  static readonly DESIGN = '시안';
  private static readonly TITLE_MAX = 40;
  private static readonly RECEIVE_MS = 10 * 60_000;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: 제어 문자를 막는 것이 목적이다
  private static readonly UNSAFE = /[/\\\u0000-\u001f\u007f:*?"<>|]/g;

  private used = 0;
  private readonly lines: string[] = [];
  private readonly skipped: string[] = [];
  private designLine: string | null = null;

  private constructor(readonly dir: string) {}

  /** 이름 조각: 폴더 · 숨김 · 제어 문자를 뺀다. 비면 대신할 이름 */
  static safe(given: string, fallback: string, max = HandoffInputs.TITLE_MAX): string {
    const clean = given.replace(HandoffInputs.UNSAFE, ' ').replace(/\s+/g, ' ').trim();
    const cut = [...clean.replace(/^\.+/, '')].slice(0, max).join('').trim();
    return cut === '' ? fallback : cut;
  }

  /** 받은 버전의 폴더 이름: 차례-결과물 이름-v버전 */
  static folderOf(index: number, version: ReceivedVersion): string {
    return `${index + 1}-${HandoffInputs.safe(version.title, '결과물')}-v${version.n}`;
  }

  /** 받은 버전 파일의 이름: 장은 N.png, 나머지는 서버의 이름을 거른 것 */
  static fileOf(file: ReceivedFile): string {
    const page = /^page-(\d{1,2})$/.exec(file.part);
    if (page) return `${page[1]}.png`;
    return HandoffInputs.safe(file.name, `${file.part}.bin`, 120);
  }

  /** 받을 것을 모두 받는다. 받을 것이 없으면 null (단락도 없다) */
  static async fetch(input: {
    inputs: () => Promise<string>;
    received: readonly ReceivedVersion[];
    design: PickedDesign | null;
    taskId: string;
    runToken: string | null;
    server: MoidaServer | null;
    serverUrl: string;
    mcpUrl: string;
    signal: AbortSignal;
    note: (event: RunEvent) => void;
  }): Promise<HandoffInputs | null> {
    const versions = input.received.slice(0, HandoffInputs.VERSIONS_MAX);
    const design = input.server === null ? null : input.design;
    if (versions.length === 0 && design === null) return null;
    const dir = join(await input.inputs(), HandoffInputs.DIR);
    await mkdir(dir, { mode: 0o700 });
    const got = new HandoffInputs(dir);
    input.note(new RunEvent(RunEvent.READ, '넘겨받은 디자인 · 결과물을 받아요', 0));
    if (design !== null && input.server !== null)
      await got.design(design, input.server, input.serverUrl, input.taskId, input.signal);
    if (input.runToken !== null && versions.length > 0) {
      const client = new McpClient(input.mcpUrl, input.runToken);
      for (const [i, v] of versions.entries())
        await got.version(i, v, client, input.serverUrl, input.signal);
    }
    input.note(
      new RunEvent(
        RunEvent.RESULT,
        `넘겨받은 것을 받았어요 (${Math.ceil(got.used / 1024 / 1024)}MB, 건너뜀 ${got.skipped.length})`,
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
      folders: this.lines.length === 0 ? null : this.lines.join('\n'),
      skipped: this.skipped.length === 0 ? null : this.skipped.map((s) => `- ${s}`).join('\n'),
    });
  }

  private room(bytes: number | null): boolean {
    return bytes === null || this.used + bytes <= HandoffInputs.BYTES_MAX;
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

  private async version(
    index: number,
    v: ReceivedVersion,
    client: McpClient,
    serverUrl: string,
    signal: AbortSignal,
  ): Promise<void> {
    const folder = HandoffInputs.folderOf(index, v);
    const names: string[] = [];
    for (const file of v.files) {
      const name = HandoffInputs.fileOf(file);
      if (!this.room(file.bytes)) {
        this.skipped.push(`${folder}/${name}: 300MB 한도를 넘어 받지 않았어요`);
        continue;
      }
      if (names.length === 0) await mkdir(join(this.dir, folder), { mode: 0o700 });
      try {
        this.used += await this.receive(
          client,
          serverUrl,
          v.versionId,
          file,
          join(this.dir, folder, name),
          signal,
        );
        names.push(name);
      } catch (error) {
        if (signal.aborted) throw error;
        this.skipped.push(`${folder}/${name}: ${(error as Error).message}`);
      }
    }
    if (names.length > 0) this.lines.push(`- ${folder}/: ${names.join(' · ')}`);
  }

  /** 표를 받아 파일 하나를 흘려 받는다. 한도를 넘으면 지우고 MaterialGone */
  private async receive(
    client: McpClient,
    serverUrl: string,
    versionId: string,
    file: ReceivedFile,
    path: string,
    signal: AbortSignal,
  ): Promise<number> {
    let ticket: Json;
    try {
      ticket = await client.call(
        'room_download_begin',
        { version_id: versionId, part: file.part },
        0,
        signal,
      );
    } catch (error) {
      if (error instanceof ToolRefused) throw new MaterialGone(error.message);
      throw error;
    }
    const res = await fetch(new URL(ticket.text('download_path'), serverUrl), {
      headers: { [ticket.text('header')]: ticket.text('token') },
      signal: AbortSignal.any([AbortSignal.timeout(HandoffInputs.RECEIVE_MS), signal]),
    });
    if (!res.ok || res.body === null)
      throw new ServerUnreachable(`파일을 받지 못했어요 (${res.status})`);
    const limit = HandoffInputs.BYTES_MAX - this.used;
    let size = 0;
    const counted = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        size += chunk.length;
        if (size > limit) return done(new MaterialGone('300MB 한도를 넘어 받지 않았어요'));
        done(null, chunk);
      },
    });
    try {
      await pipeline(
        Readable.fromWeb(res.body as never),
        counted,
        createWriteStream(path, { flags: 'wx', mode: 0o600 }),
      );
    } catch (error) {
      await rm(path, { force: true });
      throw error;
    }
    return size;
  }
}
