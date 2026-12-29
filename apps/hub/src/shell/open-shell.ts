import { join } from 'node:path';
import type { AppBridge } from '../app-bridge';
import { SecretMask } from '../secret-mask';
import { PageCamera } from '../shot/page-camera';
import { PageShots } from '../shot/page-shots';
import { ShotBook } from '../shot/shot-book';
import type { ShotSender } from '../transfers';
import { Fence } from './fence';
import { ShellHand } from './shell-hand';
import { ShellProcs } from './shell-procs';

export interface OpenShell {
  readonly shell: ShellHand;
  readonly fence: Fence;
  /** 켜 둔 개발 서버의 화면 확인 (5d-3장) */
  readonly shots: PageShots;
  /** 앱 화면에 도는 명령과 격리의 지금 모습을 알린다. changed는 도는 명령이 바뀐 때 */
  show(bridge: AppBridge, changed: () => void): void;
  close(): void;
}

/** 셸 손과 격리 한 벌. 격리는 앱을 켤 때 바로 해 본다: 첫 명령이 기다리지 않게 */
export function openShell(hubHome: string, sender: ShotSender, screen: () => AppBridge): OpenShell {
  const fence = new Fence(hubHome);
  const mask = new SecretMask();
  const procs = new ShellProcs(mask);
  const camera = new PageCamera();
  const book = new ShotBook(join(hubHome, 'shots'));
  const shots = new PageShots(procs, camera, book, sender, mask, (view) =>
    screen().tell('jobShots', view),
  );
  const shell = new ShellHand(undefined, mask, procs, undefined, fence, shots);
  return {
    shell,
    fence,
    shots,
    show: (bridge, changed) => {
      procs.onChange(() => {
        bridge.procs(procs.list());
        shots.changed();
        changed();
      });
      void fence.state().then((state) => bridge.fence(state));
    },
    close: () => {
      procs.stopAll();
      camera.close();
      fence.close();
    },
  };
}
