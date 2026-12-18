import type { RunLog } from './redactor';
import type { RunnerAbility } from './runner-ability';
import type { RunnerConfig } from './runner-config';
import { SandboxRoom } from './sandbox-room';
import { SigninRun } from './signin-run';

/** 러너를 켤 때 한 번: 지난번에 남은 폴더를 치우고 이 러너가 할 수 있는 것을 알린다 */
export class RunnerGreeting {
  static async sweep(config: RunnerConfig, ability: RunnerAbility, log: RunLog): Promise<void> {
    const swept = await SigninRun.sweep();
    if (swept > 0) log.info(`지난번에 남은 로그인 폴더 ${swept}개를 지웠어요`);
    log.info(ability.line);
    if (config.concurrency > 1) log.info(`동시에 하는 일: ${config.concurrency}개까지`);
    const agent = config.agentUser;
    if (ability.sandbox && agent) {
      if (agent.isSelf) log.info('AI가 러너와 같은 사용자로 돌아요 (시험용). 칸에서는 쓰지 마세요');
      const rooms = await SandboxRoom.sweep(config.workDir, agent);
      if (rooms > 0) log.info(`지난번에 남은 작업 자리 ${rooms}개를 지웠어요`);
    }
    if (ability.tools.length === 0 && ability.signinTools.length === 0)
      log.info('이 컴퓨터에서 쓸 수 있는 AI CLI가 없어요. 설치한 뒤 러너를 다시 켜 주세요');
    if (Object.keys(config.ownLogins).length === 0)
      log.info('AI 로그인은 콘솔의 AI 메뉴에서 해요. 로그인이 없는 도구의 일은 서버가 주지 않아요');
  }
}
