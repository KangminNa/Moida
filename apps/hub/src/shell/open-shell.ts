import type { AppBridge } from '../app-bridge';
import { Fence } from './fence';
import { ShellHand } from './shell-hand';

export interface OpenShell {
  readonly shell: ShellHand;
  readonly fence: Fence;
  /** 앱 화면에 도는 명령과 격리의 지금 모습을 알린다. changed는 도는 명령이 바뀐 때 */
  show(bridge: AppBridge, changed: () => void): void;
  close(): void;
}

/** 셸 손과 격리 한 벌. 격리는 앱을 켤 때 바로 해 본다: 첫 명령이 기다리지 않게 */
export function openShell(hubHome: string): OpenShell {
  const fence = new Fence(hubHome);
  const shell = new ShellHand(undefined, undefined, undefined, undefined, fence);
  return {
    shell,
    fence,
    show: (bridge, changed) => {
      shell.procs.onChange(() => {
        bridge.procs(shell.procs.list());
        changed();
      });
      void fence.state().then((state) => bridge.fence(state));
    },
    close: () => {
      shell.procs.stopAll();
      fence.close();
    },
  };
}
