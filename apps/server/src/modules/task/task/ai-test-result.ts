import type { Sql } from '../../platform';
import { AiLoginRepository } from '../ai/ai-login.repository';
import { Task } from './task';

// 연결 확인의 결과 적기: 작업이 끝날 때(JobService의 임대 끝 · JobSubmitService의 끝내기) 같은 트랜잭션에서. 잠그는 순서는 작업 → 로그인
// biome-ignore lint/complexity/noStaticOnlyClass: 두 쓰기 서비스가 함께 쓰는 한 동작
export class AiTestResult {
  /**
   * 연결 확인이 끝나면 결과를 로그인에 남긴다. 러너가 사라져 끝난 확인도 실패로 남긴다.
   * 작업에 적힌 판이 아니면 그사이 토큰을 바꾼 것이다: 옛 토큰의 결과를 새 토큰에 적지 않는다.
   */
  static async note(tx: Sql, task: Task, now: Date): Promise<void> {
    if (!task.is(Task.AI_TEST) || !task.ended) return;
    const logins = new AiLoginRepository(tx);
    const login = await logins.lockTool(task.spaceId, task.toolFor(null) ?? '');
    if (login === null || !task.tests(login.version)) return;
    login.noteTest(task.failure, now);
    await logins.save(login);
  }
}
