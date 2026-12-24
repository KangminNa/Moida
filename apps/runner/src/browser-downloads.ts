import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, rm } from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { DownloadPlace, SeenDownload } from './cdp-downloads';
import type { MoidaServer } from './moida-server';
import { OutputBatch, OutputFile } from './output-batch';
import { OutputUploader } from './output-uploader';
import { RunEvent } from './progress';
import type { RunRef } from './run-ref';
import type { RunnerConfig } from './runner-config';

/** 올릴 내려받기 하나 또는 뺀 이유 */
export class DownloadPick {
  constructor(
    readonly guid: string,
    readonly name: string,
    /** 빼면 그 이유 */
    readonly skip: string | null,
  ) {}
}

// 사이트 일이 내려받은 파일을 그 작업의 결과물로 올린다 (검색 S8 (b), 2026-12-05, AI 없음).
// 관문(GateDownloads)이 센 이 일의 내려받기만: Chromium이 함께 보는 폴더에 guid 이름으로 쓴 파일을 사이트가 권한 이름으로 올린다.
// 한도: 10개 · 하나에 50MB · 형식은 그림 · PDF · 글 · 표 · 문서 · zip. 넘거나 형식이 다르면 올리지 않고 실행 기록에 남긴다.
// 들어오는 것이라 승인은 없다 (다른 사이트로 올리는 것은 지금처럼 승인 뒤에만). 올렸든 뺐든 받은 파일은 지운다.
export class BrowserDownloads {
  static readonly FILES_MAX = 10;
  static readonly FILE_MAX = 50 * 1024 * 1024;
  static readonly TYPES: ReadonlySet<string> = new Set([
    '.png',
    '.jpg',
    '.jpeg',
    '.gif',
    '.webp',
    '.svg',
    '.pdf',
    '.txt',
    '.md',
    '.html',
    '.json',
    '.xml',
    '.csv',
    '.tsv',
    '.xlsx',
    '.xls',
    '.ods',
    '.docx',
    '.doc',
    '.pptx',
    '.hwp',
    '.hwpx',
    '.odt',
    '.zip',
  ]);

  constructor(
    private readonly place: DownloadPlace,
    private readonly server: MoidaServer,
    private readonly serverUrl: string,
    private readonly run: RunRef,
  ) {}

  /** 설정에 자리가 있으면 */
  static of(config: RunnerConfig, server: MoidaServer, run: RunRef): BrowserDownloads | null {
    const place = config.browserDownloads;
    return place ? new BrowserDownloads(place, server, config.serverUrl, run) : null;
  }

  /** 이름 · 형식 · 개수로 고른다 (크기는 파일을 보고 ship이) */
  static pick(seen: readonly SeenDownload[]): DownloadPick[] {
    const used = new Set<string>();
    let kept = 0;
    return seen.map((d) => {
      const name = BrowserDownloads.nameOf(d.suggested, used);
      const type = extname(name).toLowerCase();
      if (!/^[0-9A-Za-z-]{1,64}$/.test(d.guid))
        return new DownloadPick(d.guid, name, '알 수 없는 내려받기예요');
      if (!BrowserDownloads.TYPES.has(type))
        return new DownloadPick(d.guid, name, '그림 · PDF · 글 · 표 · 문서 · zip만 올려요');
      if (kept >= BrowserDownloads.FILES_MAX)
        return new DownloadPick(d.guid, name, `일 하나에 ${BrowserDownloads.FILES_MAX}개까지예요`);
      kept++;
      used.add(name);
      return new DownloadPick(d.guid, name, null);
    });
  }

  /** 올린 수. 끝내 서버에 닿지 못하면 실행 기록에 남기고 일은 그대로 끝낸다 (남은 파일은 지운다) */
  async ship(
    seen: readonly SeenDownload[],
    signal: AbortSignal,
    note: (event: RunEvent) => void,
  ): Promise<number> {
    if (seen.length === 0) return 0;
    const files: OutputFile[] = [];
    const picks = BrowserDownloads.pick(seen);
    for (const pick of picks) {
      const path = join(this.place.runnerDir, pick.guid);
      const reason = pick.skip ?? (await BrowserDownloads.fileProblem(path));
      if (reason) {
        note(new RunEvent(RunEvent.ERROR, `내려받은 파일에서 뺐어요: ${pick.name}: ${reason}`, 0));
        continue;
      }
      const { size } = await lstat(path);
      files.push(new OutputFile(pick.name, path, size, await BrowserDownloads.hash(path)));
    }
    try {
      if (files.length === 0) return 0;
      const uploader = new OutputUploader(this.server, this.serverUrl);
      const sent = await uploader.uploadAll(this.run, files, signal, note);
      if (typeof sent === 'string') {
        note(new RunEvent(RunEvent.ERROR, sent, 0));
        return 0;
      }
      if (sent > 0)
        note(new RunEvent(RunEvent.WRITE, `내려받은 파일 ${sent}개를 결과물로 올렸어요`, 0));
      return sent;
    } finally {
      for (const pick of picks)
        if (/^[0-9A-Za-z-]{1,64}$/.test(pick.guid))
          await rm(join(this.place.runnerDir, pick.guid), { force: true });
    }
  }

  /** 사이트가 권한 이름을 결과물 이름 규칙에 맞춘다. 겹치면 (2) · (3)을 붙인다 */
  static nameOf(suggested: string, used: ReadonlySet<string>): string {
    const base = suggested
      // biome-ignore lint/suspicious/noControlCharactersInRegex: 제어 문자를 지우는 것이 이 줄의 일이다
      .replace(/[/\\\u0000-\u001f\u007f]/g, '_')
      .trim()
      .replace(/^\.+/, '');
    const type = extname(base);
    const stem = (base.slice(0, base.length - type.length) || 'download').slice(0, 100);
    let name = `${stem}${type}`;
    for (let n = 2; used.has(name) || OutputBatch.nameProblem(name) !== null; n++) {
      name = `${stem} (${n})${type}`;
      if (n > 99) return `download-${Date.now()}${type}`;
    }
    return name;
  }

  private static async fileProblem(path: string): Promise<string | null> {
    const info = await lstat(path).catch(() => null);
    if (!info) return '받은 파일이 없어요 (브라우저와 러너가 같은 폴더를 보지 않아요)';
    if (!info.isFile()) return '보통 파일이 아니에요';
    if (info.size === 0) return '빈 파일이에요';
    if (info.size > BrowserDownloads.FILE_MAX) return '파일 하나는 50MB까지예요';
    return null;
  }

  private static async hash(path: string): Promise<string> {
    const digest = createHash('sha256');
    for await (const chunk of createReadStream(path)) digest.update(chunk as Buffer);
    return digest.digest('hex');
  }
}
