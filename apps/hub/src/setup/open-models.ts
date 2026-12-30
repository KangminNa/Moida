import { join } from 'node:path';
import type { AppBridge } from '../app-bridge';
import type { AppCommands } from '../app-commands';
import type { AppModa } from '../app-moda';
import type { HubReady } from '../app-shapes';
import { openGithub } from '../github/open-github';
import type { WebAdd } from '../github/web-add';
import type { HubLink } from '../hub-link';
import { ClaudeL2, type L2, NO_L2 } from '../l2';
import { RunnerCli } from '../runner-cli';
import { PreferLocalL2, ServerL2 } from '../server-l2';
import type { HubRest } from '../ship/app-pulls';
import { ClaudeSetup, type ClaudeSetupView } from './claude-setup';
import { CodexSetup, type CodexSetupView } from './codex-setup';
import { FirstSteps, type FirstView } from './first-steps';

/** core → 앱 claude */
export interface SetupView extends ClaudeSetupView {
  readonly first: FirstView;
  readonly codex: CodexSetupView;
}

/** 이 컴퓨터의 AI(Claude · Codex)와 그 준비 한 벌: 처음 준비 · 빠른 모델 · 앱의 준비 카드를 잇는다 */
export function openModels(needs: {
  readonly hubHome: string;
  /** claude 모델 이름. off면 L2 없이 exact 단계만 */
  readonly model: string;
  readonly desktop: boolean;
  readonly moda: AppModa;
  readonly bridge: AppBridge;
  readonly link: () => HubLink | null;
  /** 서버의 REST (가져온 저장소 등록) */
  readonly mcp: HubRest;
}): {
  readonly setup: ClaudeSetup;
  readonly first: FirstSteps;
  /** 앱이 누른 것: 로그인 · 확인은 setup(Claude) · codex, 허락 · 시작하기는 first, 프로젝트 추가는 github가 한다 */
  readonly commands: Pick<AppCommands, 'setup' | 'github'>;
  readonly l2: L2;
  readonly serverL2: ServerL2;
  /** 웹의 프로젝트 추가 창 (HubLink가 서버의 누름을 넘긴다) */
  readonly github: WebAdd;
  /** 이 컴퓨터의 claude가 떠 있는가 */
  readonly here: () => boolean;
  /** 준비 카드 (T4): 연결 · 빠른 모델이 바뀔 때마다 앱 화면에 */
  readonly ready: () => void;
  /** 로그아웃: 이 컴퓨터의 AI 로그인을 모두 지운다 */
  readonly forget: () => void;
  readonly stop: () => void;
} {
  const { model, moda, bridge } = needs;
  const ready = (): void => {
    const where: HubReady['l2'] = local?.ready ? 'local' : serverL2.ready ? 'server' : 'none';
    bridge.ready({ desktop: needs.desktop, l2: where });
  };
  const changed = () => {
    needs.link()?.l2Changed();
    ready();
  };
  // 빠른 모델 (T2 2026-12-18): 이 컴퓨터의 claude가 있으면 그것, 없으면 서버 러너가 대신 푼다
  const local =
    model === 'off' ? null : new ClaudeL2(model, 'claude', changed, () => moda.claudeEnv());
  const serverL2 = new ServerL2();
  ready();
  let last: ClaudeSetupView | null = null;
  let lastCodex: CodexSetupView | null = null;
  const show = () => {
    if (moda.files && last && lastCodex)
      bridge.claude({ ...last, first: first.view(), codex: lastCodex });
  };
  const first: FirstSteps = new FirstSteps(join(needs.hubHome, 'hub-first.json'), {
    status: () => needs.link()?.status ?? null,
    give: (hand, target) => needs.link()?.grantGive(hand, target),
    show,
    found: (tool) => RunnerCli.find(tool) !== null,
  });
  const setup = new ClaudeSetup({
    own: moda,
    show: (view) => {
      last = view;
      show();
    },
    // 로그인하지 않은 claude로는 켜지 않는다: 물을 때마다 실패한다
    changed: (usable, installed) => {
      local?.stop();
      if (usable) local?.start();
      else changed();
      if (installed) moda.renew();
    },
  });
  const codex = new CodexSetup({
    own: moda,
    show: (view) => {
      lastCodex = view;
      show();
    },
    installed: () => moda.renew(),
  });
  const github = openGithub(needs.hubHome, needs.mcp, bridge, needs.link);
  void codex.open();
  void setup.open();
  return {
    setup,
    first,
    commands: {
      setup: (step) => {
        if (step && 'tool' in step) void codex.step(step);
        else {
          void setup.step(step);
          if (step) void first.step(step);
        }
      },
      github: (press) => void github.add.press(press),
    },
    l2: local ? new PreferLocalL2(local, serverL2) : NO_L2,
    serverL2,
    github: github.web,
    here: () => local?.ready === true,
    ready,
    forget: () => {
      setup.stop();
      void setup.use(null);
      codex.forget();
      github.add.stop();
      github.web.forget();
      // 다른 사람 · 다른 서버가 쓸 수 있다: 웹에서 받기는 다시 묻는다
      void github.add.press({ do: 'askAgain' });
    },
    stop: () => {
      setup.stop();
      codex.stop();
      github.add.stop();
      local?.stop();
    },
  };
}
