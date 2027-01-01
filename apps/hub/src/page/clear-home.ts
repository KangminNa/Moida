import { rmSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

/**
 * 시험이 쓴 브라우저의 폴더를 지운다. 닫힌 뒤에도 딸린 프로세스가 잠깐 더 쓰는데,
 * rmSync의 maxRetries는 폴더의 목록을 다시 읽지 않아 새로 생긴 파일을 지우지 못한다. 그래서 처음부터 다시 한다
 */
export async function clearHome(dir: string): Promise<void> {
  for (let left = 30; ; left--) {
    try {
      return rmSync(dir, { recursive: true, force: true });
    } catch (error) {
      if (left === 0) throw error;
      await sleep(200);
    }
  }
}
