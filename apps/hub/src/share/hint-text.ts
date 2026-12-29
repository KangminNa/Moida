import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** 사람의 AI 도구에 붙이는 안내 글의 틀 (skills/moida-runner/references/prompts-context.md). 한 번만 읽는다 */
// biome-ignore lint/complexity/noStaticOnlyClass: 틀 하나를 읽는 곳
export class HintText {
  private static all: string | null = null;

  /** 틀 하나. 빌드한 앱은 dist/skills, 저장소에서는 skills의 원본 */
  static of(name: 'context-hint' | 'context-done' | 'context-rules' | 'context-overlap'): string {
    if (HintText.all === null) {
      const rest = 'skills/moida-runner/references/prompts-context.md';
      const built = join(__dirname, '../..', rest);
      const file = existsSync(built) ? built : join(__dirname, '../../../..', rest);
      HintText.all = readFileSync(file, 'utf8');
    }
    return HintText.all.split(`<!-- ${name} -->`)[1]?.split('<!--')[0]?.trim() ?? '';
  }
}
