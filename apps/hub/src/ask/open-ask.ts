import type { PushCaller } from '@moida/transcript';
import type { AppBridge } from '../app-bridge';
import type { AppCommands } from '../app-commands';
import { openFolder } from '../open-folder';
import type { DevPages } from '../shell/open-shell';
import { AppPulls, type HubRest } from '../ship/app-pulls';
import { WorkShips } from '../ship/work-ships';
import type { Workspaces } from '../workspace/workspaces';
import { HubJobs } from './hub-jobs';
import { HubOptions } from './hub-options';
import { HubRivals, type RivalChange } from './hub-rivals';
import { HubTalk, type TalkView } from './hub-talk';
import { HubTodos } from './hub-todos';
import { HubWorks, type WorksView } from './hub-works';
import type { JobPress } from './job-press';
import type { LiveLine } from './live-line';
import { type ByteSender, PhotoBox } from './photo-box';
import { RecentAsks } from './recent-asks';
import { WorkTrail } from './work-trail';

type RivalFile = { readonly plus: number | null; readonly minus: number | null };
const NO_FOLDER = { refused: 'no_folder', message: null, value: null } as const;
/** O.D · 빠른 입력에서 시킨 일 */
const QUICK = { kind: 'desktop', folder: null, copy: false } as const;

/** main이 앱의 대화에 닿는 길 */
export interface OpenAsk {
  /** null이면 러너가 꺼졌다 */
  heard(line: LiveLine | null): void;
  /** Moda의 도구가 커밋 · PR을 청하는 곳 (PcShipTool) */
  readonly ships: Pick<WorkShips, 'plea'>;
  /** 화면과 코드를 오간 순서. 도는 스크립트를 함께 본다 */
  readonly trail: Pick<WorkTrail, 'beside' | 'ran'>;
  /** 로그아웃 */
  stop(): void;
  readonly commands: Pick<
    AppCommands,
    'ask' | 'askNew' | 'photo' | 'works' | 'workStop' | 'todo' | 'job'
  >;
}

/** 앱에서 Moda에게 맡기기 한 벌 (T7 · 5d-2): O.D의 대화, 화면에 연 작업, 작업 목록, 할 일 카드 */
export function openAsk(
  hubHome: string,
  mcp: PushCaller & HubRest & ByteSender,
  loggedIn: () => boolean,
  bridge: AppBridge,
  workspaces: Pick<Workspaces, 'canCopy' | 'seeCode' | 'copyAt' | 'ship'>,
  /** 화면 차례를 기다리는 대화 */
  inLine: () => readonly string[],
  { shots, live }: DevPages,
): OpenAsk {
  const trail = new WorkTrail(hubHome, (view) => bridge.tell('trail', view));
  const showJob = (view: TalkView) => {
    bridge.tell('job', view);
    trail.seen(view.chatId);
  };
  const quick: HubTalk = new HubTalk(mcp, loggedIn, (view) => {
    bridge.talk(view);
    if (jobs.talk === quick) showJob(view);
  });
  const jobs: HubJobs = new HubJobs({
    quick,
    talk: () => new HubTalk(mcp, loggedIn, showJob),
    canCopy: (folder) => workspaces.canCopy(folder),
    show: (talk) => showJob(talk.view()),
  });
  const recent = new RecentAsks(hubHome, (view) => bridge.tell('asks', view));
  const showWorks = (view: WorksView) => {
    bridge.tell('works', view);
    jobs.seen(view.items);
  };
  const works = new HubWorks(mcp, loggedIn, showWorks, inLine);
  const changed = async (copy: string): Promise<RivalChange | null> => {
    const dir = workspaces.copyAt(copy);
    const seen = dir && (await workspaces.seeCode(dir, { what: 'changes', path: '' }));
    const files = seen && (seen.value as { files: RivalFile[] } | null)?.files;
    if (!files) return null;
    const sum = (side: 'plus' | 'minus') => files.reduce((n, f) => n + (f[side] ?? 0), 0);
    return { files: files.length, plus: sum('plus'), minus: sum('minus') };
  };
  const rivals = new HubRivals(
    mcp,
    loggedIn,
    { changed, after: (id) => shots.after(id) },
    {
      engines: (view) => bridge.tell('engines', view),
      rivals: (view) => bridge.tell('rivals', view),
    },
  );
  const options = new HubOptions(mcp, loggedIn, (view) => bridge.tell('options', view));
  const photos = new PhotoBox(mcp, (view) => bridge.tell('photo', view));
  const ships = new WorkShips({
    git: (dir, ask) => workspaces.ship(dir, ask),
    pulls: new AppPulls(mcp),
    seen: (chatId) => works.view().items.find((i) => i.chatId === chatId) ?? null,
    work: (chatId) => works.one(chatId),
    settled: (chatId) => works.settled(chatId),
    show: (view) => bridge.tell('jobShip', view),
  });
  /** 보냈다: 최근에 시킨 말에 두고, 커밋 · PR을 시켰는지 사람이 쓴 글(said)에서만 읽어 둔다 */
  const sent = (talk: HubTalk, text: string, redirect: boolean, said: string | null = null) => {
    if (said === null && text) recent.add(text);
    const { chatId } = talk.view();
    if (chatId) ships.said(chatId, said ?? text, redirect);
  };
  /** 작업이 일하는 폴더. 후보의 것을 보면 그 사본 */
  const folderOf = (chatId: string, copy: string | null): string | null => {
    const at = works.view().items.find((i) => i.chatId === chatId)?.place;
    return (copy === null ? (at?.copy ?? at?.dir) : workspaces.copyAt(copy)) ?? null;
  };
  const press = async (p: JobPress): Promise<void> => {
    if (p.do === 'open') {
      jobs.open(p.chatId);
      trail.show(p.chatId);
    }
    if (p.do === 'send') {
      const { talk } = jobs;
      if (await jobs.send(p.text, p.redirect, p.place, p.more))
        sent(talk, p.text, p.redirect, p.said);
    }
    if (p.do === 'shipLook') void ships.look(p.chatId);
    if (p.do === 'ship') void ships.go(p.chatId, p.wish);
    if (p.do === 'shipFollow') void ships.follow(p.chatId, p.on);
    if (p.do === 'look')
      bridge.tell('jobPlace', { folder: p.folder, copy: await workspaces.canCopy(p.folder) });
    if (p.do === 'shots') {
      if (p.again && p.path !== null) await shots.again(p.chatId, p.path);
      else shots.look(p.chatId, p.path);
    }
    if (p.do === 'live') void live.press(p, p.act === 'look' ? folderOf(p.chatId, p.copy) : null);
    if (p.do === 'engines') void rivals.engines();
    if (p.do === 'options') void options.read(p.chatId);
    if (p.do === 'rivals') rivals.look(p.chatId);
    if (p.do === 'pick') void rivals.pick(p);
    if (p.do !== 'folder' && p.do !== 'code') return;
    // 서버가 알려 준 자리라도 이 컴퓨터에서 허락한 폴더만 연다
    const at = works.view().items.find((i) => i.chatId === p.chatId)?.place;
    if (p.do === 'code') {
      const dir = folderOf(p.chatId, p.copy);
      const seen = dir ? await workspaces.seeCode(dir, p.look) : NO_FOLDER;
      bridge.tell('jobCode', { chatId: p.chatId, copy: p.copy, ...p.look, ...seen });
      return;
    }
    if (at && (await workspaces.canCopy(at.dir)) !== null) openFolder(at.copy ?? at.dir);
  };
  const todos = new HubTodos(
    mcp,
    loggedIn,
    (folder) => workspaces.canCopy(folder),
    (view) => bridge.tell('todos', view),
  );
  return {
    ships,
    trail,
    heard: (line) => {
      if (!line) return trail.halt();
      trail.heard(line);
      quick.heard(line);
      if (jobs.talk !== quick) jobs.talk.heard(line);
      works.heard(line);
      ships.heard(line);
    },
    stop: () => {
      quick.stop();
      jobs.clear();
      recent.clear();
      trail.clear();
      works.clear();
      todos.clear();
      rivals.clear();
      photos.clear();
      ships.clear();
    },
    commands: {
      ask: (text, redirect, more) =>
        void quick.send(text, redirect, QUICK, more).then(() => {
          if (quick.view().error === null) sent(quick, text, redirect);
        }),
      photo: (p) => void photos.press(p),
      askNew: () => {
        // 화면이 같은 대화를 보고 있으면 화면은 그 대화를 그대로 둔다
        const { chatId } = quick.view();
        const shared = jobs.talk === quick;
        quick.reset();
        if (shared && chatId) jobs.open(chatId);
      },
      job: (p) => void press(p),
      works: (open) => {
        works.watch(open);
        todos.watch(open);
        rivals.watch(open);
        ships.watch(open);
      },
      workStop: (chatId) => void works.stop(chatId),
      todo: (p) => void todos.press(p),
    },
  };
}
