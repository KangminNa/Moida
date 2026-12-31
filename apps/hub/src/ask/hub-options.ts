import type { PushCaller } from '@moida/transcript';

// 입력 칸에서 고를 수 있는 모델 · 생각 정도 (서버의 chat_options, docs/허브.md 5d-9장)

type Choice = { readonly value: string; readonly label: string };

export interface ChatOptions {
  readonly engine: { readonly name: string; readonly label: string };
  readonly models: readonly Choice[];
  readonly efforts: readonly string[];
  /** 고르지 않으면 쓰는 것 */
  readonly base: { readonly model: string; readonly effort: string };
  /** 이 대화에서 고른 것. 빈 글이면 기본 */
  readonly chosen: { readonly model: string; readonly effort: string };
}

export interface OptionsView {
  /** 새 작업이면 null */
  readonly chatId: string | null;
  /** 옛 서버: 모델 고르기도 사진도 없다 */
  readonly old: boolean;
  /** 지금 읽지 못했으면 null */
  readonly got: ChatOptions | null;
}

export class HubOptions {
  constructor(
    private readonly caller: PushCaller,
    private readonly loggedIn: () => boolean,
    private readonly tell: (view: OptionsView) => void,
  ) {}

  async read(chatId: string | null): Promise<void> {
    if (!this.loggedIn()) return;
    try {
      const reply = await this.caller.call('chat_options', chatId ? { chat_id: chatId } : {});
      if ('refused' in reply) {
        this.tell({ chatId, old: reply.refused.scope === 'tool', got: null });
      } else this.tell({ chatId, old: false, got: reply.value as unknown as ChatOptions });
    } catch {
      this.tell({ chatId, old: false, got: null });
    }
  }
}
