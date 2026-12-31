import type { Json } from './json';
import type { PromptPack } from './prompt-pack';

/**
 * 화면에서 하던 회차를 폴더로 옮긴 일 (docs/허브.md 5d-11장, payload.chat.entered). CLI 세션을 잇지 못하고 새로 시작해도
 * 화면에서 알아낸 것이 남게 Moda가 옮기며 적은 글(found)을 싣는다
 */
export class JobEntered {
  constructor(readonly found: string) {}

  static from(payload: Json): JobEntered | null {
    const found = payload.child('chat').child('entered').text('found');
    return found ? new JobEntered(found) : null;
  }

  /** 지시문 단락 (틀 entered) */
  part(prompts: PromptPack): string {
    return prompts.fill('entered', { found: this.found });
  }
}
