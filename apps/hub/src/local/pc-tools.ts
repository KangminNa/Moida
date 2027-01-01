import { STEPS_MAX } from '../desktop/pilot-steps';
import type { SiteFlows } from '../flow/site-flows';
import { HandError } from '../hands';
import type { LiveDesk } from '../live/live-desk';
import type { PageLearns } from '../page/page-learns';
import { Protocol } from '../protocol';
import type { ScriptSpec, StepSpec } from '../script';
import type { WorkShips } from '../ship/work-ships';
import type { PageShots } from '../shot/page-shots';
import type { ReplyWatches } from '../watch/reply-watches';
import { LocalRefusal, type LocalScripts } from './local-scripts';
import { API_TOOLS, apiScript } from './pc-api-script';
import { PcFlowTool } from './pc-flow-tool';
import { PcLearnTool } from './pc-learn-tool';
import { PcPageTool } from './pc-page-tool';
import { PcShipTool } from './pc-ship-tool';
import { PcShotTool } from './pc-shot-tool';
import { PcTeachTool } from './pc-teach-tool';
import { PC_TOOLS } from './pc-tool-list';
import { scriptResult, type ToolResult, textResult } from './pc-view';
import { PcWatchTools } from './pc-watch-tools';

// 앱의 로컬 MCP 도구 pc_* (M3, docs/허브.md 5j). 모양은 서버의 hub_look · hub_act · hub_run · hub_status · hub_reply · hub_stop과
// 같고 hub_id만 없다 (이 컴퓨터). 서버의 기본값 · 한도를 그대로 따른다 (ScriptPlanInput · HubActInput)

type Args = Readonly<Record<string, unknown>>;

const VERB = /^[a-z][a-z_.]{0,39}$/;
const WAIT_MAX = 120;
const BODY_MAX = 32 * 1024;
const HANDS = ['files', 'shell', 'desktop'] as const;

/** 남이 쓴 글이 깨운 차례인가: 사이트의 새것 · 지켜보던 상대의 말. 사람이 시킨 차례면 null */
export type ReadTurn = 'arrive' | 'reply' | null;

export class PcTools {
  private readonly watch: PcWatchTools | null;
  private readonly flow: PcFlowTool | null;
  private readonly shot: PcShotTool | null;
  private readonly page: PcPageTool | null;
  private readonly ship: PcShipTool | null;
  private readonly teach: PcTeachTool | null;
  private readonly learn: PcLearnTool | null;

  constructor(
    private readonly scripts: LocalScripts,
    watches?: ReplyWatches,
    flows?: SiteFlows,
    shots?: PageShots,
    ships?: Pick<WorkShips, 'plea'>,
    learns?: PageLearns,
    live?: Pick<LiveDesk, 'taken' | 'folderOf'>,
  ) {
    this.page = live ? new PcPageTool(scripts, live) : null;
    this.teach = learns ? new PcTeachTool(scripts, learns.icons) : null;
    this.learn = learns ? new PcLearnTool(scripts, learns.teach) : null;
    this.ship = ships ? new PcShipTool(ships) : null;
    this.shot = shots ? new PcShotTool(scripts, shots) : null;
    this.flow = flows ? new PcFlowTool(flows) : null;
    this.watch = watches ? new PcWatchTools(watches) : null;
  }

  /** tools/list. 손가락이 없는 컴퓨터에는 지켜보기 · 사이트 도구를 보이지 않는다. read: 남이 쓴 글이 깨운 차례(읽기만) */
  list(read: ReadTurn): readonly { name: string }[] {
    return PC_TOOLS.filter(
      ({ name }) =>
        (this.watch !== null || !PcWatchTools.NAMES.has(name)) &&
        PcFlowTool.shown(name, this.flow !== null) &&
        (this.shot !== null || name !== PcShotTool.NAME) &&
        (this.page !== null || !PcPageTool.NAMES.has(name)) &&
        (this.ship !== null || name !== PcShipTool.NAME) &&
        (this.teach !== null || (name !== PcTeachTool.NAME && name !== PcLearnTool.NAME)) &&
        (read !== 'arrive' || PcFlowTool.readable(name)) &&
        (read !== 'reply' || PcWatchTools.HEARD.has(name)),
    ).map((tool) => (tool.name === PcLearnTool.NAME ? (this.learn?.told(tool) ?? tool) : tool));
  }

  /** tools/call 하나. 잘못된 입력 · 거절은 isError로 */
  async call(taskId: string, name: string, args: Args, read: ReadTurn): Promise<ToolResult> {
    try {
      if (
        read === 'reply' ? !PcWatchTools.HEARD.has(name) : read && !PcFlowTool.readable(name, args)
      )
        throw new LocalRefusal('read_only', '남이 쓴 글로 시작한 차례라 읽기만 할 수 있어요');
      if (read && API_TOOLS.has(name) && !this.flow?.covers(args.site))
        throw new LocalRefusal('read_only', '이 차례에는 자동화를 켜 둔 사이트만 읽을 수 있어요');
      if (this.flow && name === PcFlowTool.NAME)
        return textResult(await this.flow.call(taskId, args));
      if (this.watch && PcWatchTools.NAMES.has(name))
        return textResult(await this.watch.call(taskId, name, args));
      if (this.ship && name === PcShipTool.NAME)
        return textResult(await this.ship.call(taskId, args));
      if (this.shot && name === PcShotTool.NAME) return await this.shot.call(taskId, args);
      if (this.page && PcPageTool.NAMES.has(name)) return await this.page.call(taskId, name, args);
      if (this.learn && name === PcLearnTool.NAME) return textResult(this.learn.call(taskId, args));
      if (this.teach && name === PcTeachTool.NAME) return await this.teach.call(taskId, args);
      return await this.dispatch(taskId, name, args);
    } catch (error) {
      if (!(error instanceof LocalRefusal || error instanceof HandError)) throw error;
      return textResult({ code: error.code, message: error.message }, true);
    }
  }

  private async dispatch(taskId: string, name: string, a: Args): Promise<ToolResult> {
    if (API_TOOLS.has(name))
      return this.start(taskId, PcTools.script(apiScript(name, a)), false, null, WAIT_MAX);
    switch (name) {
      case 'pc_look': {
        const app = typeof a.app === 'string' ? a.app.slice(0, 100) : null;
        const step = PcTools.look('screen', PcTools.int(a, 'monitor', 1, 8), app);
        const script = PcTools.desktop('화면 보기', [], [step], 30);
        return this.start(taskId, script, false, null, 30);
      }
      case 'pc_act':
        return this.start(taskId, PcTools.act(a), false, PcTools.requestId(a), PcTools.wait(a, 60));
      case 'pc_do':
        return this.start(
          taskId,
          PcTools.goal(a),
          false,
          PcTools.requestId(a),
          PcTools.wait(a, 120),
        );
      case 'pc_run': {
        const script = PcTools.script(a.script);
        return this.start(
          taskId,
          script,
          a.dry_run === true,
          PcTools.requestId(a),
          PcTools.wait(a, 30),
        );
      }
      case 'pc_status':
        return scriptResult(
          await this.scripts.wait(taskId, PcTools.id(a), PcTools.wait(a, 0) * 1000),
        );
      case 'pc_reply': {
        const id = PcTools.id(a);
        const steps = PcTools.script({
          goal: '답',
          scope: { hands: [...HANDS] },
          steps: a.steps,
        }).steps;
        this.scripts.reply(taskId, id, steps);
        return scriptResult(await this.scripts.wait(taskId, id, PcTools.wait(a, 30) * 1000));
      }
      case 'pc_stop': {
        const id = PcTools.id(a);
        this.scripts.stop(taskId, id);
        return scriptResult(this.scripts.get(taskId, id));
      }
      default:
        throw new LocalRefusal('unknown_tool', `모르는 도구예요: ${name}`);
    }
  }

  private async start(
    taskId: string,
    script: ScriptSpec,
    dryRun: boolean,
    requestId: string | null,
    waitS: number,
  ): Promise<ToolResult> {
    const id = this.scripts.run(taskId, script, dryRun, requestId);
    return scriptResult(await this.scripts.wait(taskId, id, waitS * 1000));
  }

  /** hub_act와 같은 짧은 스크립트: 단계들 + 끝의 보기, 막히면 묻지 않는다 */
  private static act(a: Args): ScriptSpec {
    const why = PcTools.text_(a, 'why', 200);
    const apps = Array.isArray(a.apps)
      ? a.apps.filter((x) => typeof x === 'string').slice(0, 20)
      : [];
    const look = a.look === undefined ? (apps.length === 0 ? 'screen' : 'window') : a.look;
    if (look !== 'screen' && look !== 'window' && look !== 'none')
      PcTools.bad('look', 'screen · window · none 중 하나예요');
    if (look === 'screen' && apps.length > 0)
      PcTools.bad('look', '화면 전체를 보려면 apps를 비워요 (앱을 적으면 window)');
    const raw = Array.isArray(a.steps) ? a.steps : [];
    if (raw.length < 1 || raw.length > 3) PcTools.bad('steps', '단계는 1~3개예요');
    const steps: StepSpec[] = raw.map((s) => {
      const r = (s ?? {}) as Args;
      if (typeof r.verb !== 'string' || !VERB.test(r.verb))
        PcTools.bad('steps[].verb', '소문자 · _ · . 만 써요');
      return {
        kind: 'exact',
        hand: 'desktop',
        verb: r.verb as string,
        args: (r.args as Args) ?? {},
      };
    });
    const monitor = PcTools.int(a, 'monitor', 1, 8);
    const end = look === 'none' ? [] : [PcTools.look(look as 'screen' | 'window', monitor)];
    const script = PcTools.desktop(why, apps, [...steps, ...end], 60);
    return PcTools.script(
      a.background === undefined ? script : { ...script, background: a.background },
    );
  }

  /** hub_do와 같은 스크립트 (HubDoInput): do 한 단계. 사람의 확인을 기다릴 시간을 더 둔다 */
  private static goal(a: Args): ScriptSpec {
    const goal = PcTools.text_(a, 'goal', 2000);
    const seconds = PcTools.int(a, 'seconds', 10, 600) ?? 180;
    const args: Record<string, unknown> = { goal, seconds };
    for (const key of ['app', 'url', 'until'] as const)
      if (a[key] !== undefined) args[key] = PcTools.text_(a, key, 500);
    if (a.tab !== undefined) args.tab = PcTools.text_(a, 'tab', 200);
    if (a.feature !== undefined) args.feature = PcTools.text_(a, 'feature', 40);
    if (a.aim !== undefined) args.aim = PcTools.text_(a, 'aim', 120);
    if (a.steps !== undefined) args.steps = PcTools.stages(a.steps);
    const monitor = PcTools.int(a, 'monitor', 1, 8);
    if (monitor !== null) args.monitor = monitor;
    const apps = typeof args.app === 'string' ? [args.app] : [];
    const steps: StepSpec[] = [{ kind: 'exact', hand: 'desktop', verb: 'do', args }];
    const script = PcTools.desktop(goal.slice(0, 200), apps, steps, seconds + 300);
    return PcTools.script({ ...script, background: 'off' });
  }

  /** 나눠 할 단계 (D1b). HubDoInput과 같은 한도 */
  private static stages(raw: unknown): Args[] {
    const list = Array.isArray(raw) ? raw : [];
    if (list.length < 2 || list.length > STEPS_MAX) PcTools.bad('steps', `2~${STEPS_MAX}개예요`);
    return list.map((one) => {
      const a = (one ?? {}) as Args;
      const what = PcTools.text_(a, 'do', 500);
      return a.until === undefined
        ? { do: what }
        : { do: what, until: PcTools.text_(a, 'until', 300) };
    });
  }

  private static desktop(
    goal: string,
    apps: readonly string[],
    steps: readonly StepSpec[],
    seconds: number,
  ): ScriptSpec {
    return {
      goal,
      scope: { hands: ['desktop'], apps },
      steps,
      limits: { seconds, retries: 0, l2_turns: 0 },
    };
  }

  private static look(
    look: 'screen' | 'window',
    monitor: number | null,
    app: string | null = null,
  ): StepSpec {
    const whole = { ...(monitor === null ? {} : { monitor }), ...(app === null ? {} : { app }) };
    const args = look === 'screen' ? whole : {};
    return { kind: 'exact', hand: 'desktop', verb: look === 'screen' ? 'screen' : 'shot', args };
  }

  /** 서버의 ScriptPlanInput처럼 기본값을 채우고 모양을 본다 */
  static script(raw: unknown): ScriptSpec {
    if (raw === null || typeof raw !== 'object') PcTools.bad('script', '스크립트가 없어요');
    const r = raw as Record<string, unknown>;
    const scope = (r.scope ?? {}) as Record<string, unknown>;
    const limits = (r.limits ?? {}) as Record<string, unknown>;
    const spec = {
      ...r,
      scope: { sites: [], apps: [], folders: [], ...scope },
      limits: { seconds: 120, retries: 1, l2_turns: 20, ...limits },
    };
    const hands = (spec.scope as { hands?: unknown }).hands;
    if (Array.isArray(hands) && hands.includes('browser'))
      PcTools.bad('script.scope.hands', 'browser 손은 없어요. desktop 손으로 브라우저 앱을 다뤄요');
    for (const s of Array.isArray(r.steps) ? r.steps : []) {
      const verb = (s as Args | null)?.verb;
      if (verb !== undefined && (typeof verb !== 'string' || !VERB.test(verb)))
        PcTools.bad('script.steps[].verb', '소문자 · _ · . 만 써요');
    }
    if (JSON.stringify(spec).length > BODY_MAX) PcTools.bad('script', '스크립트가 32KB를 넘어요');
    const problems = Protocol.problemsOf('script', spec);
    if (problems.length > 0) PcTools.bad('script', problems.slice(0, 5).join(', '));
    return spec as unknown as ScriptSpec;
  }

  private static id(a: Args): string {
    const id = a.script_id;
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id))
      PcTools.bad('script_id', 'uuid여야 해요');
    return id as string;
  }

  private static requestId(a: Args): string | null {
    const v = a.request_id;
    if (v === undefined || v === null) return null;
    if (typeof v !== 'string' || v.length < 1 || v.length > 200)
      PcTools.bad('request_id', '1~200자예요');
    return v as string;
  }

  private static wait(a: Args, fallback: number): number {
    return PcTools.int(a, 'wait_seconds', 0, WAIT_MAX) ?? fallback;
  }

  private static int(a: Args, key: string, min: number, max: number): number | null {
    const v = a[key];
    if (v === undefined || v === null) return null;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max)
      PcTools.bad(key, `${min}~${max}의 정수예요`);
    return v as number;
  }

  private static text_(a: Args, key: string, max: number): string {
    const v = a[key];
    if (typeof v !== 'string' || v.trim() === '' || v.length > max)
      PcTools.bad(key, `1~${max}자예요`);
    return (v as string).trim();
  }

  private static bad(field: string, why: string): never {
    throw new LocalRefusal('invalid', `${field}: ${why}`);
  }
}
