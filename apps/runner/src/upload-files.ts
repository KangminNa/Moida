import { randomUUID } from 'node:crypto';
import { chmod, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { MaterialBroken, MaterialDownloader, MaterialGone } from './material-downloader';
import type { MoidaServer } from './moida-server';
import type { RunnerConfig } from './runner-config';

/** 승인 카드에 실어 보낼 파일 하나 (browser_click_hold의 files) */
export type UploadFile = { output_id: string; name: string; size: number; mime: string };

/**
 * 받아 둔 파일을 브라우저와 함께 보는 자리 (2026-12-06): 러너가 쓰는 폴더(MOIDA_BROWSER_UPLOADS)와
 * Chrome이 읽는 같은 폴더의 경로(MOIDA_BROWSER_UPLOADS_AT, 비우면 같은 경로). 서버 브라우저는 다른 컨테이너라 이것이 있어야 넣을 수 있다
 */
export class UploadPlace {
  constructor(
    readonly runnerDir: string,
    readonly browserDir: string,
  ) {}
}

/** 올릴 파일을 받지 못함 (같은 대화의 것이 아님 · 휴지통 · 형식 · 크기). 이유는 실패 글로 그대로 보인다 */
export class UploadRefused extends Error {}

// 승인 뒤 파일 올리기의 파일 쪽 (2026-11-30). 결과물은 AI가 아니라 러너가 받는다: AI가 멈춘 그 일이 임대를 쥐고 있을 때
// begin_download로 받아 둔다 (코어가 같은 대화의 결과물인지 본다, TaskQuery.heldMaterial). 승인을 기다리는 동안은 임대가
// 없어서 붙잡을 때 미리 받아 러너의 임시 폴더에 둔다: moida-uploads/<클릭 id>/. 넣고 나면(또는 그만두면) 지운다.
// 러너가 다시 뜨면 받아 둔 파일이 없을 수 있다: 그때는 넣지 않고(changed) 관리자가 직접 하거나 다시 맡긴다.
// 형식(그림 · PDF · 글자)과 크기(20MB, 10개)는 서버 · 러너가 함께 본다. 이틀 지난 폴더는 다음에 받을 때 치운다.
// 서버 브라우저(다른 컨테이너, 다른 사용자)는 함께 보는 자리(UploadPlace)로 받고, Chrome이 읽도록 폴더 755 · 파일 644로 연다
// (그 볼륨은 러너와 브라우저만 붙이고 브라우저는 읽기 전용). Chrome에게는 Chrome 쪽 경로로 넘긴다 (paths)
export class UploadFiles {
  static readonly MAX = 10;
  static readonly BYTES = 20 * 1024 * 1024;
  private static readonly MIMES =
    /^(image\/(png|jpeg|gif|webp)|application\/pdf|text\/(plain|markdown|csv))$/;
  private static readonly STALE_MS = 2 * 24 * 60 * 60 * 1000;

  private readonly root: string;

  constructor(private readonly place: UploadPlace | null = null) {
    this.root = place?.runnerDir ?? join(tmpdir(), 'moida-uploads');
  }

  /** 설정의 자리로 (없으면 러너의 임시 폴더: 브라우저가 같은 기계에 있을 때) */
  static of(config: RunnerConfig): UploadFiles {
    return new UploadFiles(config.browserUploads);
  }

  /** 이 일의 임대로 결과물들을 받아 임시 자리에 둔다. 받은 자리와 카드에 실을 줄. 하나라도 못 받으면 UploadRefused */
  async fetch(
    server: MoidaServer,
    serverUrl: string,
    taskId: string,
    outputIds: readonly string[],
    signal: AbortSignal,
  ): Promise<{ staged: string; files: UploadFile[] }> {
    await this.sweep();
    const staged = join(this.root, `staged-${randomUUID()}`);
    const shared = this.place !== null;
    await mkdir(staged, { recursive: true, mode: shared ? 0o755 : 0o700 });
    if (shared) await chmod(staged, 0o755);
    const downloader = new MaterialDownloader(server, serverUrl, UploadFiles.BYTES);
    const files: UploadFile[] = [];
    try {
      for (const id of outputIds) {
        const got = await downloader.download(taskId, id, staged, signal).catch((error) => {
          if (error instanceof MaterialGone || error instanceof MaterialBroken)
            throw new UploadRefused(
              `올릴 파일을 받지 못했어요 (${id.slice(0, 8)}): ${error.message}`,
            );
          throw error;
        });
        if (!UploadFiles.MIMES.test(got.mime))
          throw new UploadRefused(
            `그림 · PDF · 글자 파일만 올려요: ${got.name} (${got.mime || '모름'})`,
          );
        if (shared) await chmod(join(staged, got.name), 0o644);
        files.push({ output_id: id, name: got.name, size: got.size, mime: got.mime });
      }
    } catch (error) {
      await rm(staged, { recursive: true, force: true });
      throw error;
    }
    return { staged, files };
  }

  /** 붙잡은 뒤 받은 자리를 클릭 id의 자리로 옮긴다 */
  async keep(staged: string, clickId: string): Promise<void> {
    await rm(this.dirOf(clickId), { recursive: true, force: true });
    await rename(staged, this.dirOf(clickId));
  }

  /** 승인된 클릭의 파일들의 Chrome 쪽 경로 (카드에 실린 이름 순서). 하나라도 없으면 null (러너가 다시 떴다) */
  async paths(clickId: string, names: readonly string[]): Promise<string[] | null> {
    const dir = this.dirOf(clickId);
    const there = new Set(await readdir(dir).catch(() => [] as string[]));
    if (names.length === 0 || names.some((n) => !there.has(n))) return null;
    const seen = join(this.place?.browserDir ?? this.root, basename(dir));
    return names.map((n) => join(seen, n));
  }

  /** 넣었거나 그만둔 클릭의 파일을 지운다 (받기 실패로 남은 자리도) */
  async drop(at: string): Promise<void> {
    const dir = at.startsWith(this.root) ? at : this.dirOf(at);
    await rm(dir, { recursive: true, force: true });
  }

  private dirOf(clickId: string): string {
    if (!/^[0-9a-f-]{36}$/i.test(clickId)) throw new Error('맞지 않는 클릭 id예요');
    return join(this.root, clickId);
  }

  /** 이틀 지난 자리를 치운다 (승인되지 않고 끝난 클릭) */
  private async sweep(): Promise<void> {
    const names = await readdir(this.root).catch(() => [] as string[]);
    const now = Date.now();
    for (const name of names) {
      const dir = join(this.root, name);
      const info = await stat(dir).catch(() => null);
      if (info && now - info.mtimeMs > UploadFiles.STALE_MS)
        await rm(dir, { recursive: true, force: true });
    }
  }
}
