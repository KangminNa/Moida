import { type Actor, Operation, Read, RuleViolation } from '../../../apps/server/src/plugin-api';
import { BrowserScreenGateway } from './screen.gateway';
import type { Send } from './screen-actions';
import type { ScreenChooser } from './screen-cast';
import type { ScreenCastGateway } from './screen-cast.gateway';
import { FilesPutView } from './views';

// 사람이 콘솔 화면에서 파일 올리기 (2026-12-10 "올리기를 눌러도 아무 일도 일어나지 않아").
// 서버 브라우저는 창 관리자 없는 가상 화면이라 Chrome의 파일 고르기 창이 Chrome 뒤에 깔리고, 콘솔은 페이지 그림만 받아
// 그 창이 보이지 않았다. 이제 화면 연결(Cast)이 파일 고르기 창을 가로채(Page.setInterceptFileChooserDialog) 띄우지 않고,
// 뜬 칸을 콘솔에 알린다(흘려받기의 chooser 사건). 사람이 내 컴퓨터에서 고른 파일은 조각으로 와서 페이지 안에서 File로 모이고,
// 다 오면 그 칸의 files에 넣고 input · change를 낸다 (러너의 승인 뒤 파일 넣기 BrowserUploads와 같은 방식).
// 파일은 서버 메모리를 지나기만 하고 디스크 · DB · 기록에 남지 않는다. 사람이 누르고 고른 것이라 승인이 없다 (원칙 7은 AI의 일).

/** 올리기 한 번의 한도: 모두 합친 크기 · 파일 수 (러너의 Playwright 한도와 같은 크기) */
export const FILES_BYTES = 50 * 1024 * 1024;
export const FILES_MAX = 20;
/** 조각 하나의 base64 글자 수 (원본 256KB). JSON 본문 한도 512KB 안 */
export const PART_CHARS = 349_528;

/** 한 번 보내는 일: 조각 하나(last면 그 파일의 끝) · 다 보냈음 · 그만둠 */
export type FilesStep =
  | { step: 'part'; name: string; type: string; data: string; last: boolean }
  | { step: 'done' }
  | { step: 'cancel' };

/** 페이지가 돌려준 결과: 쌓인 바이트 수 · 넣은 파일 수, 또는 한도를 넘음 */
export type FilesResult = { ok: true; count: number } | { ok: false; reason: 'bytes' | 'files' };

export class ScreenFiles {
  /** 페이지 안에서 칸(this)에 부르는 함수. 조각을 칸에 쌓고, done이면 files로 넣는다 */
  private static readonly STEP =
    `function (step, name, type, data, last, multiple, maxBytes, maxFiles) {
    const key = Symbol.for('moida.screenFiles');
    const box = this[key] || (this[key] = { files: [], parts: [], bytes: 0 });
    if (step === 'cancel') { delete this[key]; return 0; }
    if (step === 'part') {
      const raw = atob(data);
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      box.bytes += bytes.length;
      if (box.bytes > maxBytes) { delete this[key]; return 'bytes'; }
      box.parts.push(bytes);
      if (last) {
        if (box.files.length >= maxFiles) { delete this[key]; return 'files'; }
        box.files.push(new File(box.parts, name, { type, lastModified: Date.now() }));
        box.parts = [];
      }
      return box.bytes;
    }
    delete this[key];
    const moved = new DataTransfer();
    for (const file of multiple ? box.files : box.files.slice(0, 1)) moved.items.add(file);
    this.files = moved.files;
    this.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    this.dispatchEvent(new Event('change', { bubbles: true }));
    return moved.files.length;
  }`;

  /** 가로챈 칸에 한 걸음을 보낸다. 칸이 사라졌으면 던진다 (페이지가 바뀜) */
  static async apply(send: Send, chooser: ScreenChooser, step: FilesStep): Promise<FilesResult> {
    const resolved = await send('DOM.resolveNode', { backendNodeId: chooser.node });
    const objectId = (resolved.object as { objectId?: string } | undefined)?.objectId;
    if (!objectId) throw new Error('파일 칸이 사라졌어요');
    try {
      const part = step.step === 'part' ? step : null;
      const args = [
        step.step,
        part?.name ?? '',
        part?.type ?? '',
        part?.data ?? '',
        part?.last ?? false,
        chooser.multiple,
        FILES_BYTES,
        FILES_MAX,
      ];
      const reply = await send('Runtime.callFunctionOn', {
        objectId,
        functionDeclaration: ScreenFiles.STEP,
        arguments: args.map((value) => ({ value })),
        returnByValue: true,
      });
      if (reply.exceptionDetails) throw new Error('파일을 칸에 넣지 못했어요');
      const value = (reply.result as { value?: unknown } | undefined)?.value;
      if (value === 'bytes' || value === 'files') return { ok: false, reason: value };
      return { ok: true, count: typeof value === 'number' ? value : 0 };
    } finally {
      await send('Runtime.releaseObject', { objectId }).catch(() => undefined);
    }
  }
}

type FilesInput = { tab: string; chooser: number } & FilesStep;

/**
 * POST /api/p/browser-tabs/screen/files: 콘솔 화면에 뜬 파일 고르기(chooser)에 파일 넣기 (관리자).
 * { tab, chooser, step: part, name, type?, data(base64 조각), last } 를 파일마다 차례로, 다 보내면 { step: done },
 * 그만두면 { step: cancel }. 칸이 닫혔으면(넣음 · 그만둠 · 페이지가 바뀜) 422 chooser_closed, 한도를 넘으면 422 files_too_large
 */
export class ScreenFilesPut extends Read<FilesInput> {
  readonly name = 'screenFiles';
  readonly allow = Operation.OWNER;

  constructor(private readonly cast: ScreenCastGateway) {
    super();
  }

  input(raw: unknown): FilesInput {
    return this.fields(raw, (f) => {
      const tab = f.text('tab', 64);
      if (tab && !BrowserScreenGateway.TAB_ID.test(tab)) f.reject('tab', '맞지 않는 탭 id예요');
      const chooser = f.integer('chooser', 1, Number.MAX_SAFE_INTEGER);
      const step = f.text('step', 10);
      if (step === 'done' || step === 'cancel') return { tab, chooser, step };
      if (step !== 'part') f.reject('step', 'part · done · cancel 중 하나예요');
      const data = f.optionalText('data', PART_CHARS) ?? '';
      if (data && !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) f.reject('data', 'base64여야 해요');
      return {
        tab,
        chooser,
        step: 'part',
        name: f.text('name', 200),
        type: f.optionalText('type', 100) ?? '',
        data,
        last: f.boolean('last'),
      };
    });
  }

  async run(_work: unknown, _actor: Actor, input: FilesInput): Promise<FilesPutView> {
    const { tab, chooser, ...step } = input;
    const result = await this.cast.putFiles(tab, chooser, step);
    if (result === null)
      throw new RuleViolation('파일 고르기가 닫혔어요. 올리기를 다시 눌러 주세요').because(
        'chooser_closed',
      );
    if (!result.ok)
      throw new RuleViolation(
        result.reason === 'bytes'
          ? `한 번에 ${FILES_BYTES / 1024 / 1024}MB까지 올려요`
          : `한 번에 파일 ${FILES_MAX}개까지 올려요`,
      ).because('files_too_large');
    return new FilesPutView(step.step === 'done' ? result.count : null);
  }
}
