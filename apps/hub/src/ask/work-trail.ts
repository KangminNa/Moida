import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { SecretScrubber } from '@moida/secrets';
import type { RunObserver, RunView } from '../run-board';
import type { ScriptSpec } from '../script';
import type { LiveLine } from './live-line';

export type TrailWhere = 'screen' | 'files';

/** 작업의 한 걸음: 화면에서 한 일 하나, 또는 다음 화면 일까지 이어진 코드 일 */
export interface TrailStep {
  readonly where: TrailWhere;
  readonly what: string;
  /** 쓴 앱이나 고친 파일 */
  readonly note: string;
  readonly state: 'now' | 'done' | 'fail';
  readonly at: string;
}

/** 앱 화면의 "이 작업의 순서" (core → 앱 trail) */
export interface TrailView {
  readonly chatId: string;
  readonly steps: readonly TrailStep[];
  /** 이 작업이 쓴 앱 */
  readonly apps: readonly string[];
  /** 마지막으로 본 화면. 앱이 떠 있는 동안만 둔다 */
  readonly shot: string | null;
}

type Step = { -readonly [K in keyof TrailStep]: TrailStep[K] };
interface Trail {
  readonly steps: Step[];
  readonly apps: string[];
}
/** 지금 하는 코드 일에서 고친 파일과 가장 무거운 동작 */
interface Coding {
  readonly files: Set<string>;
  weight: number;
}

/**
 * 작업마다 화면과 코드를 오간 순서 (docs/허브.md 5d-11장). 화면은 이 컴퓨터의 스크립트로, 코드는 러너의 live 줄로 안다.
 * 서버에는 보내지 않고 이 컴퓨터의 파일에만 둔다. 로그아웃하면 지운다
 */
export class WorkTrail implements RunObserver {
  static readonly CHATS_MAX = 40;
  static readonly STEPS_MAX = 30;
  private static readonly WHAT_MAX = 120;
  private static readonly CODE = ['코드 읽기', '명령 실행', '코드 고치기'] as const;
  /** 폴더의 개발 화면을 여는 명령들. 셸 손이지만 사람이 보기에는 화면이다 */
  private static readonly PAGES: ReadonlySet<string> = new Set(['page', 'problems', 'shot']);
  private readonly path: string;
  private readonly scrubber = new SecretScrubber();
  private readonly trails: Map<string, Trail>;
  private readonly shots = new Map<string, string>();
  private readonly coding = new Map<string, Coding>();
  /** 도는 스크립트 → 그 대화와 걸음 */
  private readonly runs = new Map<string, { chatId: string; step: Step }>();
  private shown: string | null = null;

  constructor(
    hubHome: string,
    private readonly changed: (view: TrailView) => void,
  ) {
    this.path = join(hubHome, 'hub-trails.json');
    this.trails = this.saved();
  }

  /** 화면이 이 작업을 열었다. 다시 열면 다시 보낸다 */
  show(chatId: string | null): void {
    this.shown = chatId;
    this.tell(chatId);
  }

  /** 새 작업이 대화가 되었다 */
  seen(chatId: string | null): void {
    if (chatId !== this.shown) this.show(chatId);
  }

  /** 스크립트를 함께 보는 곳을 하나 더 둔다 */
  beside(first: RunObserver): RunObserver {
    return {
      started: (...a) => [first, this].forEach((o) => void o.started(...a)),
      event: (...a) => [first, this].forEach((o) => void o.event(...a)),
      replied: (...a) => first.replied(...a),
    };
  }

  started(
    id: string,
    script: ScriptSpec,
    dryRun: boolean,
    _by: string | null,
    chat: (() => string) | null = null,
  ): void {
    const chatId = chat?.();
    if (dryRun || !chatId) return;
    const where = WorkTrail.where(script);
    const app = where === 'screen' ? WorkTrail.app(script) : null;
    const trail = this.trailOf(chatId);
    if (app && !trail.apps.includes(app)) trail.apps.push(app);
    const last = trail.steps.at(-1);
    // 보기만 하는 것과 코드를 고치다 부른 명령은 하던 걸음에 넣는다
    const same =
      last?.where === where &&
      (where === 'screen' ? WorkTrail.looks(script) : this.coding.has(chatId));
    if (last && same) last.state = 'now';
    const step = last && same ? last : this.push(chatId, where, script.goal, app ?? '');
    this.runs.set(id, { chatId, step });
    this.keep(chatId);
  }

  event(id: string, kind: string, data: Readonly<Record<string, unknown>>): void {
    const run = this.runs.get(id);
    if (!run || kind !== 'script.end') return;
    this.runs.delete(id);
    // 코드 일은 명령 하나가 끝나도 이어진다. 끝은 다음 화면 일이나 회차의 끝이 정한다
    if (run.step.where === 'files' && this.coding.has(run.chatId)) return;
    const did = data.did as { done?: unknown } | undefined;
    run.step.state = data.status === 'done' && did?.done !== false ? 'done' : 'fail';
    this.keep(run.chatId);
  }

  replied(): void {}

  /** 도는 스크립트의 화면 한 장. 찍은 화면만 (셸 · 파일 일에는 화면이 없다) */
  ran(run: RunView | null): void {
    if (!run?.shot || !run.chatId || run.where !== 'screen') return;
    if (this.shots.get(run.chatId) === run.shot) return;
    this.shots.delete(run.chatId);
    this.shots.set(run.chatId, run.shot);
    const oldest = this.shots.keys().next().value;
    if (this.shots.size > 5 && oldest !== undefined) this.shots.delete(oldest);
    this.tell(run.chatId);
  }

  /** 러너의 live 줄: 폴더에서 하는 코드 일 */
  heard(line: LiveLine): void {
    const { chatId, dir, state } = line;
    if (!chatId || state === 'ready') return;
    if (state !== 'work') this.rest(chatId);
    if (state !== 'work' || !dir) return;
    const weight = WorkTrail.weight(line);
    if (weight === null) return;
    let now = this.coding.get(chatId);
    let step = this.trails.get(chatId)?.steps.at(-1);
    if (!now || step?.where !== 'files') {
      now = { files: new Set(), weight };
      step = this.push(chatId, 'files', WorkTrail.CODE[weight] ?? '', '');
      this.coding.set(chatId, now);
    }
    const before = `${step.what}${step.note}`;
    for (const path of line.files) now.files.add(basename(path.replaceAll('\\', '/')));
    now.weight = Math.max(now.weight, weight);
    step.what = WorkTrail.CODE[now.weight] ?? step.what;
    const [first, ...rest] = now.files;
    step.note = first ? (rest.length > 0 ? `${first} 외 ${rest.length}개` : first) : '';
    if (`${step.what}${step.note}` !== before || step.state !== 'now' || !before) {
      step.state = 'now';
      this.keep(chatId);
    }
  }

  /** 러너가 꺼졌다 */
  halt(): void {
    for (const chatId of [...this.coding.keys()]) this.rest(chatId);
  }

  /** 로그아웃 */
  clear(): void {
    this.trails.clear();
    this.shots.clear();
    this.coding.clear();
    this.runs.clear();
    this.shown = null;
    rmSync(this.path, { force: true });
  }

  /** 회차가 끝났다: 하던 코드 일을 닫는다 */
  private rest(chatId: string): void {
    if (!this.coding.delete(chatId)) return;
    const step = this.trails.get(chatId)?.steps.at(-1);
    if (step?.where === 'files' && step.state === 'now') step.state = 'done';
    this.keep(chatId);
  }

  private push(chatId: string, where: TrailWhere, what: string, note: string): Step {
    const { steps } = this.trailOf(chatId);
    const last = steps.at(-1);
    if (last?.where === 'files' && last.state === 'now') last.state = 'done';
    if (where === 'screen') this.coding.delete(chatId);
    const text = this.scrubber.scrub(what.split('\n')[0] ?? '').slice(0, WorkTrail.WHAT_MAX);
    const step: Step = { where, what: text, note, state: 'now', at: new Date().toISOString() };
    steps.push(step);
    if (steps.length > WorkTrail.STEPS_MAX) steps.shift();
    return step;
  }

  private trailOf(chatId: string): Trail {
    const old = this.trails.get(chatId);
    if (old) return old;
    const trail: Trail = { steps: [], apps: [] };
    this.trails.set(chatId, trail);
    const oldest = this.trails.keys().next().value;
    if (this.trails.size > WorkTrail.CHATS_MAX && oldest !== undefined) this.trails.delete(oldest);
    return trail;
  }

  private keep(chatId: string): void {
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, JSON.stringify([...this.trails]), { mode: 0o600 });
    this.tell(chatId);
  }

  private tell(chatId: string | null): void {
    if (chatId === null || chatId !== this.shown) return;
    const { steps, apps } = this.trails.get(chatId) ?? { steps: [], apps: [] };
    const shot = this.shots.get(chatId) ?? null;
    this.changed({ chatId, steps: steps.map((s) => ({ ...s })), apps: [...apps], shot });
  }

  /** 앱이 꺼질 때 하던 걸음은 끝난 것으로 읽는다 */
  private saved(): Map<string, Trail> {
    try {
      const got = JSON.parse(readFileSync(this.path, 'utf8')) as [string, Trail][];
      const trails = got.map(([id, { steps, apps }]): [string, Trail] => [
        String(id),
        {
          steps: steps.map((s) => ({ ...s, state: s.state === 'now' ? 'done' : s.state })),
          apps: apps.map(String),
        },
      ]);
      return new Map(trails.slice(-WorkTrail.CHATS_MAX));
    } catch {
      return new Map();
    }
  }

  static where(script: ScriptSpec): TrailWhere {
    const seen = script.steps.some(
      (s) =>
        s.kind === 'exact' &&
        (s.hand === 'desktop' || (s.hand === 'shell' && WorkTrail.PAGES.has(s.verb))),
    );
    return seen ? 'screen' : 'files';
  }

  /** 누르지 않고 보기만 하는 스크립트 (pc_look) */
  private static looks({ steps }: ScriptSpec): boolean {
    return steps.every((s) => s.kind === 'exact' && (s.verb === 'screen' || s.verb === 'shot'));
  }

  private static app({ scope, steps }: ScriptSpec): string | null {
    if (steps.some((s) => s.kind === 'exact' && s.hand === 'shell')) return '개발 화면';
    const asked = steps.map((s) => (s.kind === 'exact' ? s.args?.app : null));
    const name = [scope.apps?.[0], ...asked].find((a) => typeof a === 'string' && a.trim());
    if (typeof name !== 'string') return null;
    const plain = name
      .trim()
      .replace(/\.(exe|app)$/i, '')
      .slice(0, 40);
    return /^(google )?chrome$/i.test(plain) ? 'Chrome' : plain;
  }

  /** 코드 일의 무게 (CODE의 자리). 폴더에서 하는 일이 아니면 null */
  private static weight({ files, doing }: LiveLine): number | null {
    if (files.length > 0 || /^파일 (고치는|쓰는)/.test(doing)) return 2;
    if (doing.startsWith('명령 실행')) return 1;
    return /^(파일 읽는|파일 찾는|파일에서 찾는)/.test(doing) ? 0 : null;
  }
}
