import { BaseRequest } from '../../platform';

/**
 * MCP run_live { task_id, text?, thinking?, doing? } (2026-12-10): 러너가 지금 쓰는 답 · 생각 · 하는 일을 통째로 보낸다.
 * 앞의 것에 덧붙이지 않고 늘 지금 모습 전체라 하나를 놓쳐도 다음 것이 맞다. 길면 러너가 뒤쪽을 남긴다
 */
export class RunLiveInput extends BaseRequest {
  static readonly TEXT_MAX = 20_000;
  static readonly THINKING_MAX = 8_000;
  static readonly DOING_MAX = 300;

  private constructor(
    readonly taskId: string,
    readonly text: string,
    readonly thinking: string,
    readonly doing: string,
  ) {
    super();
  }

  static from(raw: unknown): RunLiveInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new RunLiveInput(
          f.uuid('task_id'),
          f.optionalText('text', RunLiveInput.TEXT_MAX) ?? '',
          f.optionalText('thinking', RunLiveInput.THINKING_MAX) ?? '',
          f.optionalText('doing', RunLiveInput.DOING_MAX) ?? '',
        ),
    );
  }
}
