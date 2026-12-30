import { AppMessage } from '../app-message';
import type { Envelope, UpType } from '../protocol';
import type { GithubView } from './add-project';
import { type GithubPress, readPress } from './github-press';

type Send = (type: UpType, data: Readonly<Record<string, unknown>>) => string | null;

/** 웹에서 누를 수 없는 것: 운영체제의 창을 띄우거나 이 컴퓨터 앞의 사람만 답할 것 */
const HERE_ONLY: readonly GithubPress['do'][] = ['home', 'folder', 'answer', 'askAgain'];

// 웹의 프로젝트 추가 창 (docs/허브.md 5d-8장): 서버의 github.press를 앱의 프로젝트 추가(AddProject)에 넘기고, 바뀔 때마다 github.state로 알린다.
// 웹이 한 번이라도 누른 연결에만 알린다: github.state를 모르는 옛 서버에는 가지 않는다.
// 목록은 바뀐 때만 싣는다. 서버가 앞의 것을 잃었으면 다시 look을 보내온다
export class WebAdd {
  /** 받는 동안의 퍼센트는 이만큼 모아 한 번 */
  static readonly GAP_MS = 700;
  /** 메시지 하나(256KB)에 들어가게 */
  private static readonly REPOS_BYTES = 200_000;
  private static readonly ABOUT_MAX = 100;
  private send: Send | null = null;
  /** 이 연결로 마지막에 보낸 목록과 단계 */
  private repos: string | null = null;
  private stage = '';
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly needs: {
      readonly connected: () => boolean;
      readonly view: () => GithubView;
      readonly press: (p: GithubPress) => void;
    },
  ) {}

  /** 서버가 보낸 것. 이 일이 아니면 false */
  take(msg: Envelope, send: Send): boolean {
    if (msg.type !== 'github.press') return false;
    const got = AppMessage.read(JSON.stringify({ ...msg.data, type: 'github' }));
    const press = got && readPress(got);
    this.send = send;
    this.repos = null;
    // 누름마다 지금 것부터: 서버는 이 답으로 새 앱인지 안다
    this.flush();
    if (press && !HERE_ONLY.includes(press.do)) this.needs.press(press);
    return true;
  }

  changed(): void {
    if (!this.send) return;
    if (WebAdd.stageOf(this.needs.view()) !== this.stage) this.flush();
    else this.timer ??= setTimeout(() => this.flush(), WebAdd.GAP_MS).unref();
  }

  /** 로그아웃: 다음 서버가 누를 때까지 알리지 않는다 */
  forget(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.send = null;
    this.repos = null;
  }

  private flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    // hello를 마치기 전에 보내면 서버가 연결을 닫는다
    if (!this.send || !this.needs.connected()) return;
    const view = this.needs.view();
    this.stage = WebAdd.stageOf(view);
    const { rows, cut } = WebAdd.fit(view.repos);
    const text = JSON.stringify(rows);
    const same = text === this.repos;
    const data = { ...view, repos: same ? null : rows, more: view.more || cut };
    if (this.send('github.state', data) !== null) this.repos = text;
  }

  private static stageOf({ account, get, loading, error }: GithubView): string {
    return JSON.stringify([account, loading, error, get && { ...get, percent: 0 }]);
  }

  private static fit(repos: GithubView['repos']): { rows: GithubView['repos']; cut: boolean } {
    const rows: GithubView['repos'][number][] = [];
    let bytes = 0;
    for (const repo of repos) {
      const row = { ...repo, about: repo.about.slice(0, WebAdd.ABOUT_MAX) };
      bytes += Buffer.byteLength(JSON.stringify(row)) + 1;
      if (bytes > WebAdd.REPOS_BYTES) return { rows, cut: true };
      rows.push(row);
    }
    return { rows, cut: false };
  }
}
