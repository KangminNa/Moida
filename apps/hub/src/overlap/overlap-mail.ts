import { appendFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

// 앱 안의 Moda에게 알릴 글을 대화마다 파일 하나에 둔다 (docs/허브.md 5p-6). 러너가 일하는 중이면 훅이, 아니면 다음 차례의 지시문이 가져가며 지운다
// (runner/overlap-note.ts). 앱을 켤 때마다 비운다: 서버가 다시 붙을 때 지금 것을 보낸다
export class OverlapMail {
  /** 러너에 자리를 알리는 환경 변수 */
  static readonly ENV = 'MOIDA_RUNNER_NOTES_DIR';
  private static readonly CHAT = /^[0-9a-f-]{36}$/;

  constructor(readonly dir: string) {
    try {
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true, mode: 0o700 });
    } catch (error) {
      console.error(
        `겹친 파일을 Moda에게 알릴 자리를 만들지 못했어요 (${(error as Error).message})`,
      );
    }
  }

  /** 두지 못해도 앱의 일은 이어 간다: 사람에게는 이미 보인다 */
  put(chatId: string, text: string): void {
    if (!OverlapMail.CHAT.test(chatId)) return;
    try {
      appendFileSync(join(this.dir, `${chatId}.txt`), `${text}\n\n`, { mode: 0o600 });
    } catch (error) {
      console.error(`겹친 파일을 Moda에게 알리지 못했어요 (${(error as Error).message})`);
    }
  }
}
