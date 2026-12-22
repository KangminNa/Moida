import { HubFastPick } from './hub-fast-pick';
import type { MoidaServer } from './moida-server';
import { PromptPack } from './prompt-pack';
import { SessionChooser } from './session-chooser';

// Moda를 띄우기 전에 빠른 모델이 하는 짧은 생각들 (claude가 있는 러너만): 명령 하나로 끝낼 일인지(T8d) · 볼 지난 세션(C5a)
export class QuickModels {
  readonly fastPick: HubFastPick;
  readonly chooser: SessionChooser;

  constructor(server: MoidaServer, skillsDir: string) {
    const prompts = PromptPack.read(skillsDir);
    this.fastPick = new HubFastPick(server, prompts);
    this.chooser = new SessionChooser(server, prompts);
  }
}
