import { join } from 'node:path';
import type { AppBridge } from '../app-bridge';
import { LiveDesk } from '../live/live-desk';
import { SecretMask } from '../secret-mask';
import { PageCamera } from '../shot/page-camera';
import { PageShots } from '../shot/page-shots';
import { ShotBook } from '../shot/shot-book';
import type { ShotSender } from '../transfers';
import { Fence } from './fence';
import { ShellHand } from './shell-hand';
import { ShellProcs } from './shell-procs';

/** 켜 둔 개발 서버의 화면: 전후로 찍기(5d-3장)와 열어 두고 문제 찾기(5d-10장) */
export interface DevPages {
  readonly shots: PageShots;
  readonly live: LiveDesk;
}

export interface OpenShell {
  readonly shell: ShellHand;
  readonly fence: Fence;
  readonly pages: DevPages;
  /** 앱 화면에 도는 명령과 격리의 지금 모습을 알린다. changed는 도는 명령이 바뀐 때 */
  show(bridge: AppBridge, changed: () => void): void;
  close(): void;
}

/** 셸 손과 격리 한 벌. 격리는 앱을 켤 때 바로 해 본다: 첫 명령이 기다리지 않게 */
export function openShell(
  hubHome: string,
  sender: ShotSender,
  screen: () => AppBridge,
  /** 로그인한 Moida 서버의 주소 */
  server: () => string | null,
): OpenShell {
  const fence = new Fence(hubHome);
  const mask = new SecretMask();
  const procs = new ShellProcs(mask);
  const camera = new PageCamera();
  const book = new ShotBook(join(hubHome, 'shots'));
  const shots = new PageShots(procs, camera, book, sender, mask, (view) =>
    screen().tell('jobShots', view),
  );
  const live = new LiveDesk(procs, mask, server, {
    tell: (view) => screen().tell('jobLive', view),
    frame: (frame) => screen().frame(frame),
  });
  const shell = new ShellHand(undefined, mask, procs, undefined, fence, shots, live);
  return {
    shell,
    fence,
    pages: { shots, live },
    show: (bridge, changed) => {
      procs.onChange(() => {
        bridge.procs(procs.list());
        shots.changed();
        live.changed();
        changed();
      });
      void fence.state().then((state) => bridge.fence(state));
    },
    close: () => {
      procs.stopAll();
      camera.close();
      live.close();
      fence.close();
    },
  };
}
