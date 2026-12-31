import type { AppLive } from './app-live';
import { Json } from './json';
import { RunEvent } from './progress';
import type { Redactor } from './redactor';
import { ToolLabel } from './tool-label';

/** 서버로 보내는 지금 모습 (run_live): 늘 통째로 */
export interface LiveSnapshot {
  readonly text: string;
  readonly thinking: string;
  readonly doing: string;
}

/** 보내는 길: 서버가 대화의 일로 받았는가 (false면 그만 보낸다) */
export type LiveSend = (snapshot: LiveSnapshot) => Promise<boolean>;

// 실시간 보기 (2026-12-10, 사용자 "생각하는 거 작업하는 거 보게"): AI CLI의 출력에서 쓰는 중인 답 · 생각 · 하는 일을 모아
// run_live로 보낸다. 실행 기록(report_progress)과 따로 간다: 기록은 남는 것이고 이것은 지나가는 모습이다.
//   답 · 생각: Claude의 조각 줄(--include-partial-messages의 stream_event). 새 메시지가 글을 쓰기 시작하면 앞 글을 비운다
//        Codex는 도중에 말을 받는 방식(CodexTalk)일 때 답의 조각이 온다. 생각은 하는 중이라고만
//   하는 일: 엔진과 상관없이 실행 기록(RunEvent)의 읽기 · 쓰기 한 줄 (Gemini는 이것만 보인다)
// 바뀐 것이 있을 때만, EVERY_MS에 한 번 넘지 않게, 한 번에 하나만 보낸다. 보내지 못해도 일은 그대로 간다 (FAILURES번이면 그만).
// 보내기 전에 토큰을 지우고(Redactor), 길면 뒤쪽을 남긴다.
export class LiveDraft {
  /** 서버의 RunLiveInput 한도 */
  static readonly TEXT_MAX = 20_000;
  static readonly THINKING_MAX = 8_000;
  static readonly DOING_MAX = 300;
  static readonly EVERY_MS = 400;
  private static readonly FAILURES = 3;
  private static readonly WRITING = '답을 쓰는 중';
  private static readonly THINKING = '생각하는 중';

  private text = '';
  private thinking = '';
  private doing = '';
  /** 새 메시지가 시작됐고 아직 그 메시지의 글 · 생각을 받지 않았다 */
  private freshText = true;
  private freshThinking = true;
  /** 부르고 아직 결과를 받지 않은 도구 */
  private readonly using = new Set<string>();
  /** 마지막으로 보낸 모습 (같으면 보내지 않는다) */
  private sent = '';
  private lastAt = 0;
  private timer: NodeJS.Timeout | null = null;
  private sending = false;
  private failures = 0;
  private off = false;

  constructor(
    private readonly send: LiveSend,
    private readonly redactor: Redactor,
    /** 같은 모습을 앱의 O.D에도 (V2, Moida 앱 안의 러너만). 서버가 받지 않는 일(나눈 일)도 알린다 */
    private readonly app: AppLive | null = null,
  ) {}

  /** 출력 한 줄과 그 줄에서 읽은 실행 기록 */
  read(line: string | null, events: readonly RunEvent[]): void {
    if (this.off && this.app === null) return;
    const before = this.key();
    if (line !== null) this.partial(line);
    for (const event of events) this.note(event);
    const edited = this.app?.edited(events.flatMap((e) => e.files)) ?? false;
    if (this.key() === before && !edited) return;
    this.app?.changed(() => this.snapshot());
    this.schedule();
  }

  /** AI가 끝났다: 기다리던 보냄을 거두고, 보낸 적이 있으면 빈 모습으로 화면의 말풍선을 거둔다 */
  async stop(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.off || this.sent === '') return;
    this.off = true;
    await this.send({ text: '', thinking: '', doing: '' }).catch(() => false);
  }

  /** 보낼 모습 (토큰을 지우고 자른 것) */
  snapshot(): LiveSnapshot {
    return {
      text: LiveDraft.tail(this.redactor.clean(this.text), LiveDraft.TEXT_MAX),
      thinking: LiveDraft.tail(this.redactor.clean(this.thinking), LiveDraft.THINKING_MAX),
      doing: LiveDraft.tail(this.redactor.clean(this.doing), LiveDraft.DOING_MAX),
    };
  }

  private partial(line: string): void {
    const json = Json.parse(line);
    if (json === null) return;
    const type = json.text('type');
    if (type === 'stream_event') this.claude(json);
    else if (type === 'item.started') this.codexItem(json.child('item').text('type'));
    else if (type === 'agent_message.delta') this.text += json.text('delta');
    else if (type === 'user') this.used(json);
  }

  /** 도구의 결과를 다 받았다: 다음 말까지는 생각하는 중이다. 두지 않으면 끝난 화면 일이 계속 하는 중으로 보인다 */
  private used(json: Json): void {
    if (this.using.size === 0) return;
    for (const part of json.child('message').list('content'))
      if (part.text('type') === 'tool_result') this.using.delete(part.text('tool_use_id'));
    if (this.using.size === 0) this.doing = LiveDraft.THINKING;
  }

  /** Codex는 답 하나가 항목 하나다. 쓰던 답을 멈추고 다시 쓰면 새 항목이 온다 */
  private codexItem(type: string): void {
    if (type === 'agent_message') {
      this.text = '';
      this.doing = LiveDraft.WRITING;
    } else if (type === 'reasoning') this.doing = LiveDraft.THINKING;
  }

  /** Claude의 조각 줄. 하위 에이전트의 줄(parent_tool_use_id)은 넘어간다 */
  private claude(json: Json): void {
    if (json.optionalText('parent_tool_use_id') !== null) return;
    const event = json.child('event');
    switch (event.text('type')) {
      case 'message_start':
        this.freshText = true;
        this.freshThinking = true;
        return;
      case 'content_block_start':
        this.start(event.child('content_block'));
        return;
      case 'content_block_delta': {
        const delta = event.child('delta');
        if (delta.text('type') === 'text_delta') this.text += delta.text('text');
        else if (delta.text('type') === 'thinking_delta') this.thinking += delta.text('thinking');
        return;
      }
      default:
        return;
    }
  }

  private start(block: Json): void {
    const type = block.text('type');
    if (type === 'text') {
      this.text = this.freshText ? '' : `${this.text}\n\n`;
      this.freshText = false;
      this.doing = LiveDraft.WRITING;
    } else if (type === 'thinking') {
      this.thinking = this.freshThinking ? '' : `${this.thinking}\n\n`;
      this.freshThinking = false;
      this.doing = LiveDraft.THINKING;
    } else if (type === 'tool_use') {
      const id = block.text('id');
      if (id) this.using.add(id);
      this.doing = ToolLabel.doing(block.text('name')) ?? ToolLabel.short(block.text('name'));
    }
  }

  /** 실행 기록의 읽기 · 쓰기를 하는 일 한 줄로. 오류 · 답은 하는 일이 아니다 */
  private note(event: RunEvent): void {
    if (!event.body) return;
    if (event.kind !== RunEvent.READ && event.kind !== RunEvent.WRITE) return;
    const verb = event.kind === RunEvent.READ ? '보는 중' : '하는 중';
    this.doing = ToolLabel.doing(event.body) ?? `${verb} · ${ToolLabel.short(event.body)}`;
  }

  private key(): string {
    return `${this.text.length}:${this.thinking.length}:${this.doing}`;
  }

  private schedule(): void {
    if (this.off || this.timer || this.sending) return;
    const wait = Math.max(0, this.lastAt + LiveDraft.EVERY_MS - Date.now());
    this.timer = setTimeout(() => void this.flush(), wait);
    this.timer.unref?.();
  }

  private async flush(): Promise<void> {
    this.timer = null;
    if (this.off) return;
    const snapshot = this.snapshot();
    const key = JSON.stringify(snapshot);
    if (key === this.sent) return;
    this.sending = true;
    this.lastAt = Date.now();
    try {
      const chat = await this.send(snapshot);
      this.sent = key;
      this.failures = 0;
      if (!chat) this.off = true;
    } catch {
      this.failures += 1;
      if (this.failures >= LiveDraft.FAILURES) this.off = true;
    } finally {
      this.sending = false;
    }
    if (!this.off && JSON.stringify(this.snapshot()) !== this.sent) this.schedule();
  }

  /** 길면 뒤쪽을 남긴다 (쓰는 중인 글은 끝이 지금이다) */
  private static tail(text: string, max: number): string {
    return text.length <= max ? text : `…${text.slice(text.length - max + 1)}`;
  }
}
