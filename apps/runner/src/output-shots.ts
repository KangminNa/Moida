import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AgentUser } from './agent-user';
import type { JobWorkspace } from './job-workspace';
import { OutputBatch } from './output-batch';
import { RunEvent } from './progress';
import { ResultShots } from './result-shots';
import { ShotBundle } from './shot-bundle';
import { StageCheck } from './stage-check';

// 칸이 없는 일(대표 · general)의 화면 결과물 검사 (2026-11-29, 사용자 "왜 자기가 만든 걸 검수하지 않고 주는거지?").
// 만들기 일은 MakeStage가 결과 화면을 찍는다. 그 밖의 일이 outputs에 HTML을 두면 올리기 전에 같은 기계 검사(ResultShots,
// 참고 비교는 빼고)를 돌린다: 떨어지면 JobRun이 찍은 그림의 경로를 실어 한 번 더 맡긴다 (틀 check-fix).
// 찍는 것은 AI가 만든 화면을 여는 일이라 러너의 권한으로 돌리지 않는다 (ShotBrowser): AI와 같은 사용자(self)로 도는
// 러너에서만 찍는다. 그 밖(운영 러너: 칸이 아니라 AI 사용자가 없다)에서는 찍지 않고 "결과 화면"을 떨어뜨려
// 화면은 만들기 일(디자이너 · 개발자)로 맡기라고 한 번 더 맡긴다: 확인하지 않은 화면을 확인한 것처럼 주지 않게.
// 찍은 그림은 결과물 폴더에 함께 두어 결과 카드에 화면이 실린다.
export class OutputShots {
  static readonly NAME = '결과 화면';
  /** 결과 카드에 싣는 찍은 그림의 이름 (ShotBrowser.VIEWS의 이름 → 결과물 이름) */
  static readonly CARD: Readonly<Record<string, string>> = {
    desktop: '결과화면-데스크톱.png',
    phone: '결과화면-폰.png',
  };
  private static readonly HTML = /\.html?$/i;

  constructor(
    private readonly place: JobWorkspace,
    /** 러너의 AI 사용자 (MOIDA_AGENT_USER). 칸이 아닌 운영 러너는 null */
    private readonly agentUser: AgentUser | null,
  ) {}

  async check(signal: AbortSignal, note: (event: RunEvent) => void): Promise<StageCheck[]> {
    const dir = this.place.outputsDir;
    const card = new Set(Object.values(OutputShots.CARD));
    const listed = (await AgentUser.listOwn(dir)) ?? [];
    const files = listed.filter(
      (e) => e.file && !card.has(e.name) && OutputBatch.nameProblem(e.name) === null,
    );
    if (!files.some((f) => OutputShots.HTML.test(f.name))) return [];
    const agent = this.agentUser?.isSelf ? this.agentUser : null;
    if (agent === null) {
      note(new RunEvent(RunEvent.READ, '이 자리에서는 결과 화면을 찍을 수 없어요', 0));
      return [
        StageCheck.seen(
          OutputShots.NAME,
          false,
          '찍지 못함',
          [
            '이 일이 도는 자리에서는 러너가 화면을 찍어 볼 수 없어요. 사람에게 보일 화면(HTML 페이지 · 시안 · 슬라이드)은',
            'delegate_task로 디자이너 · 개발자 역할에 만들기(make)로 맡겨요: 그 일은 러너가 화면을 찍어 검사하고 결과 카드에 화면을 실어요.',
            '맡겼으면 outputs의 HTML은 빼요. 맡길 수 없으면 마지막 답에 "화면을 열어 보지 못했다"고 분명히 적어요',
          ].join('\n'),
        ),
      ];
    }
    const bundle = await ShotBundle.gather(agent, dir, files, null);
    const room = { workDir: this.place.workDir, env: () => this.env() };
    const checks = await new ResultShots(agent, room).checks(bundle, signal, note, false);
    await this.toCard();
    return checks;
  }

  /** 찍은 그림을 결과물 폴더에 둔다 (결과 카드에 화면). 찍지 못했으면 그대로 */
  private async toCard(): Promise<void> {
    const shots = join(this.place.workDir, ResultShots.DIR);
    for (const [view, name] of Object.entries(OutputShots.CARD))
      await copyFile(join(shots, `${view}.png`), join(this.place.outputsDir, name)).catch(() => {});
  }

  private env(): Record<string, string> {
    return {
      PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
      LANG: 'C.UTF-8',
      HOME: this.place.homeDir,
    };
  }
}
