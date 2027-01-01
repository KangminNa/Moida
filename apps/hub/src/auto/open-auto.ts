import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { PushCaller } from '@moida/transcript';
import type { AppBridge } from '../app-bridge';
import type { AppCommands } from '../app-commands';
import type { LiveLine } from '../ask/live-line';
import type { Buddy } from '../buddy/buddy';
import { HubConnects } from '../connect/hub-connects';
import type { OpenDesktop } from '../desktop/open-desktop';
import type { Confirm } from '../hands';
import type { HubLink } from '../hub-link';
import { walkPress } from '../walk/walk-press';
import { connectLink } from '../web-link';
import { HeldSends } from './held-sends';
import { HubAutos } from './hub-autos';
import { Startup } from './startup';

/** 사람이 쓰는 중인지 · 잠금이 풀렸는지 보는 사이 (ms) */
const LOOK_MS = 15_000;

export interface OpenAuto {
  /** 여느 확인 창에 멈춰 두기를 더한 것 */
  readonly confirm: Confirm;
  /** null이면 러너가 꺼졌다 */
  heard(line: LiveLine | null): void;
  /** 로그아웃 */
  stop(): void;
  readonly commands: Pick<AppCommands, 'held' | 'auto' | 'startup' | 'works' | 'connect' | 'walk'>;
}

export interface AutoNeeds {
  readonly hubHome: string;
  readonly bridge: AppBridge;
  readonly mcp: PushCaller;
  readonly loggedIn: () => boolean;
  readonly link: () => HubLink | null;
  readonly server: () => string | null;
  readonly screen: Pick<OpenDesktop, 'hand' | 'page'>;
  /** Moda가 이 컴퓨터에서 일하는 중인지 안다 */
  readonly buddy: Pick<Buddy, 'working'>;
  /** 창이 보인다 · 가려졌다를 함께 들을 곳 */
  readonly works: AppCommands['works'];
}

/** 맡겨 두면 도는 일 한 벌 (8r장): 멈춰 둔 보내기 · 자동화 목록 · 컴퓨터를 켤 때 켜기 · 일하는 동안 잠들지 않기.
 *  보이는 동안만 서버에 묻는 연결 화면(docs/MCP.md 13장)도 여기서 연다 */
export function openAuto(needs: AutoNeeds): OpenAuto {
  const { hubHome, bridge, mcp, loggedIn, link } = needs;
  const { hand, page } = needs.screen;
  const held = new HeldSends({
    file: join(hubHome, 'hub-held.json'),
    page: page?.later ?? null,
    tell: (taskId, outcome, note, kind) => {
      const locked = kind === 'unlock' ? { locked: true } : {};
      // 기록은 있으면 좋은 것이다: 닿지 않아도 이 앱의 카드는 그대로다
      void mcp.call('run_held', { task_id: taskId, outcome, note, ...locked }).catch(() => null);
    },
    say: async (chatId, message) => {
      const at = { request_id: randomUUID(), chat_id: chatId, message, wait_seconds: 0 };
      return !('refused' in (await mcp.call('ask_agent', at)));
    },
    alone: (run) => link()?.local.alone(run) ?? run(),
    changed: (view) => bridge.tell('held', view),
    locked: async () => (await hand?.quiet.locked()) ?? false,
  });
  const autos = new HubAutos(mcp, loggedIn, (view) => bridge.tell('autos', view));
  const connects = new HubConnects(
    mcp,
    loggedIn,
    (view) => bridge.tell('connects', view),
    (q) => {
      const url = connectLink(needs.server(), q);
      if (url) bridge.webAt(url);
    },
    page && {
      often: () => page.walks.visits?.often() ?? [],
      walked: (site) => page.walks.knows(site),
      decline: (site) => page.walks.visits?.decline(site),
    },
  );
  if (page)
    page.walks.changed = (view) => {
      bridge.tell('walks', view);
      if (!view.now) connects.repick();
    };
  const startup = new Startup(process.env.MOIDA_HUB_APP, (view) => bridge.tell('startup', view));
  // 켜 둔 자동화가 있으면 Chrome 연결을 쉰다고 끊지 않는다: 화면이 잠기면 새로 붙을 수 없다
  page?.keep(() => autos.waiting());
  held.open();
  void startup.look();

  const look = async (quiet: NonNullable<typeof hand>['quiet']): Promise<void> => {
    if (needs.buddy.working) void quiet.awake();
    const { idle, locked } = await quiet.state();
    // 배경 창 모드 (5i): 바뀌면 서버에 (Moda가 hub_list의 inUse로 본다)
    if (idle !== null) link()?.noteIdle(idle);
    if (idle !== null && !locked && loggedIn()) held.unlocked();
  };
  if (hand) setInterval(() => void look(hand.quiet), LOOK_MS).unref();

  return {
    confirm: held.confirm(bridge),
    heard: (line) => held.heard(line),
    stop: () => {
      held.clear();
      autos.clear();
      connects.clear();
    },
    commands: {
      held: (p) => void held.press(p),
      auto: (p) => void autos.press(p),
      startup: (on) => void startup.set(on),
      connect: (p) => connects.press(p),
      walk: (p) => page && walkPress(page.walks, p),
      works: (open) => {
        needs.works(open);
        autos.watch(open);
      },
    },
  };
}
