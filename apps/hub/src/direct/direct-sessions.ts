import type { Tool } from '@moida/transcript';
import { TOOL_NAMES } from './tool-names';

// 사람이 직접 연 Claude Code · Codex 세션의 지금 상태 (docs/허브.md 5p-3). 이 앱의 메모리에만 있다: 서버로 보내지 않고 파일에도 남기지 않는다.
// 도구의 훅이 알리는 때만 안다. 허락을 누른 순간은 알리지 않아서, 그 도구가 끝났다는 소식이 와야 일하는 중으로 돌아간다

export type DirectState = 'work' | 'wait' | 'done' | 'fail' | 'halt' | 'quiet';

/** 훅이 알린 것 하나 (hooks/moida-state.mjs) */
export interface DirectEvent {
  readonly tool: Tool;
  readonly event: string;
  readonly session: string;
  /** 폴더의 이름만 */
  readonly folder: string;
  /** 하위 에이전트와 도구를 맞춰 보는 표시 (이름이 아니다) */
  readonly agent: string;
  readonly act: string;
}

/** 앱 화면의 한 줄 */
export interface DirectItem {
  readonly key: string;
  readonly tool: Tool;
  readonly folder: string;
  readonly state: DirectState;
  /** 이 상태가 된 때 */
  readonly at: string;
}

/** O.D에 보일 것 (Buddy.direct). null이면 치운다 */
export interface DirectFigure {
  readonly title: string;
  readonly doing: string;
  readonly mood: 'work' | 'wait' | 'done' | 'fail';
}

interface Entry {
  readonly tool: Tool;
  folder: string;
  state: DirectState;
  /** 이 상태가 된 때 */
  since: number;
  /** 마지막 소식 */
  heard: number;
  wait: { agent: string; act: string } | null;
}

export interface DirectOptions {
  readonly changed: (items: readonly DirectItem[]) => void;
  readonly figure: (key: string, figure: DirectFigure | null) => void;
}

const DOING: Readonly<Record<DirectFigure['mood'], string>> = {
  work: '일하는 중',
  wait: '답을 기다려요',
  done: '답을 마쳤어요',
  fail: '오류로 멈췄어요',
};

export class DirectSessions {
  /** 일하는 중인데 소식이 이만큼 없으면 확인 안 됨: 터미널을 그냥 닫으면 닫힘 소식이 오지 않는다 */
  static readonly QUIET_MS = 15 * 60_000;
  /** 상태가 이만큼 그대로면 목록에서 뺀다 */
  static readonly KEEP_MS = 60 * 60_000;
  /** 허락을 거절하면 그 도구의 끝 소식이 없다: 이만큼 지난 물음은 같은 에이전트의 다른 도구 소식으로도 풀린다 */
  static readonly WAIT_LOOSE_MS = 5_000;
  static readonly MAX = 30;

  private readonly entries = new Map<string, Entry>();
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly options: DirectOptions) {}

  heard(e: DirectEvent): void {
    const key = `direct:${e.tool}:${e.session}`;
    if (e.event === 'SessionEnd') {
      if (this.entries.delete(key)) this.options.figure(key, null);
      this.show();
      return;
    }
    const now = Date.now();
    const old = this.entries.get(key);
    const next = DirectSessions.next(e, old, now);
    if (next === null) return;
    const entry: Entry = old ?? {
      tool: e.tool,
      folder: e.folder,
      state: 'quiet',
      since: now,
      heard: now,
      wait: null,
    };
    entry.heard = now;
    entry.folder = e.folder || entry.folder;
    entry.wait = next === 'wait' ? (entry.wait ?? { agent: e.agent, act: e.act }) : null;
    this.entries.set(key, entry);
    const same = entry.state === next;
    // 답을 마친 뒤 또 마쳤다는 소식은 새 답이다
    if (same && next !== 'done') return;
    entry.state = next;
    entry.since = now;
    this.draw(key, entry);
    this.trim();
    this.show();
  }

  items(): DirectItem[] {
    const order: readonly DirectState[] = ['wait', 'fail', 'work', 'done', 'halt', 'quiet'];
    return [...this.entries]
      .sort(([, a], [, b]) => order.indexOf(a.state) - order.indexOf(b.state) || b.since - a.since)
      .map(([key, e]) => ({
        key,
        tool: e.tool,
        folder: e.folder,
        state: e.state,
        at: new Date(e.since).toISOString(),
      }));
  }

  clear(): void {
    for (const key of this.entries.keys()) this.options.figure(key, null);
    this.entries.clear();
    this.show();
  }

  /** 훅 하나가 뜻하는 상태. 바꿀 것이 없으면 null */
  private static next(e: DirectEvent, old: Entry | undefined, now: number): DirectState | null {
    switch (e.event) {
      case 'UserPromptSubmit':
        return 'work';
      case 'PermissionRequest':
        return 'wait';
      case 'Stop':
        return 'done';
      case 'StopFailure':
        return 'fail';
      // 사람이 멈췄다: 사람이 그 자리에 있으니 O.D가 알릴 것이 없다
      case 'Interrupt':
        return 'halt';
      case 'PostToolUse':
      case 'PostToolUseFailure': {
        // 답을 마친 뒤 뒤늦게 온 소식(뒤에서 도는 일)이 상태를 되돌리지 않게
        if (old && ['done', 'fail', 'halt'].includes(old.state)) return null;
        const wait = old?.wait;
        if (!old || !wait) return 'work';
        const loose = now - old.since > DirectSessions.WAIT_LOOSE_MS && wait.agent === e.agent;
        return wait.act === e.act || loose ? 'work' : 'wait';
      }
      default:
        return null;
    }
  }

  private draw(key: string, { tool, folder, state }: Entry): void {
    const name = TOOL_NAMES[tool];
    this.options.figure(
      key,
      state === 'quiet' || state === 'halt'
        ? null
        : { title: folder ? `${name} · ${folder}` : name, doing: DOING[state], mood: state },
    );
  }

  private trim(): void {
    for (const key of this.entries.keys()) {
      if (this.entries.size <= DirectSessions.MAX) return;
      this.entries.delete(key);
      this.options.figure(key, null);
    }
  }

  private show(): void {
    this.options.changed(this.items());
    this.plan();
  }

  /** 가장 먼저 때가 되는 것에 맞춰 한 번 깬다 */
  private plan(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const due = [...this.entries.values()].map((e) => DirectSessions.due(e));
    if (due.length === 0) return;
    this.timer = setTimeout(() => this.sweep(), Math.max(0, Math.min(...due) - Date.now()) + 1);
    this.timer.unref?.();
  }

  private static due(e: Entry): number {
    return e.state === 'work'
      ? e.heard + DirectSessions.QUIET_MS
      : e.since + DirectSessions.KEEP_MS;
  }

  private sweep(): void {
    const now = Date.now();
    for (const [key, entry] of [...this.entries]) {
      if (DirectSessions.due(entry) > now) continue;
      if (entry.state === 'work') {
        entry.state = 'quiet';
        entry.since = now;
      } else this.entries.delete(key);
      this.options.figure(key, null);
    }
    this.show();
  }
}
