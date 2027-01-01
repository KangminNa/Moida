import { join } from 'node:path';
import { BookFile } from './book-file';
import { type BookCommand, CommandBook } from './command-book';
import type { FlowSend } from './flow/flow-post';
import type { FlowLine, SiteFlows } from './flow/site-flows';
import { type IconLabel, LabelBook } from './label-book';
import { MapBook, type MapPlace } from './map-book';
import { type AppFeature, type AppNote, NoteBook } from './note-book';
import type { PageLearns } from './page/page-learns';
import type { Permits } from './permits';
import type { Envelope, UpType } from './protocol';
import { RoutineBook } from './routine-book';
import { type SavedApi, SiteBook } from './site/site-book';
import type { WalkedSite } from './walk/hub-walks';
import { type SiteVisits, VisitBook } from './walk/visit-book';

// 서버가 내려보내 이 컴퓨터가 들고 있는 책: 명령 책(T8c) · 앱별 사용법(V3b) · 기능 카드(V5c) · 배운 읽기 API(8o장, 앱이 쌓고 서버가 받아 둔다). 서버 · 기기마다 파일이 따로다.
// 배운 순서(D1c-2)는 이 컴퓨터가 스스로 쌓는 것이라 서버로 보내지 않는다
export class HubBooks {
  readonly commands: CommandBook;
  readonly notes: NoteBook;
  readonly sites: SiteBook;
  /** 새것을 확인하는 사이트들 (8p장). Chrome 직접 연결이 없는 컴퓨터에는 없다 */
  flows: SiteFlows | undefined;
  /** 사람이 알려 준 아이콘 이름 (8n-2장). 배운 순서처럼 이 컴퓨터에만 */
  readonly labels: LabelBook;
  /** 사이트마다 누르면 무엇이 나오는지 (8n-6장). 이 컴퓨터에만 */
  readonly maps: MapBook;
  /** 메뉴를 알아본 사이트 (8n-9장)와 일한 사이트 (MCP.md 13.9). 이 컴퓨터에만 */
  readonly walks: BookFile<WalkedSite>;
  readonly visits: VisitBook;
  /** 사람이 알려 주고 보여 주는 길. Chrome 직접 연결이 없는 컴퓨터에는 없다 */
  learns: PageLearns | undefined;
  private readonly flowBook: BookFile<FlowLine>;

  constructor(home: string, mark: string, changed: (commands: readonly BookCommand[]) => void) {
    this.commands = new CommandBook(join(home, `commands-${mark}.json`), (b) =>
      changed(b.commands),
    );
    this.notes = new NoteBook(
      new BookFile(join(home, `notes-${mark}.json`), 'notes'),
      new BookFile(join(home, `features-${mark}.json`), 'features'),
      new RoutineBook(new BookFile(join(home, `routines-${mark}.json`), 'routines')),
    );
    this.sites = new SiteBook(home, mark);
    this.labels = new LabelBook(
      new BookFile<IconLabel>(join(home, `labels-${mark}.json`), 'labels'),
    );
    this.maps = new MapBook(
      new BookFile<MapPlace>(join(home, `maps-${mark}.json`), 'places'),
      new BookFile<IconLabel>(join(home, `map-icons-${mark}.json`), 'icons'),
    );
    this.walks = new BookFile(join(home, `walks-${mark}.json`), 'walks');
    this.visits = new VisitBook(
      new BookFile<SiteVisits>(join(home, `visits-${mark}.json`), 'visits'),
    );
    this.notes.worked = (url) => this.visits.came(url);
    this.flowBook = new BookFile(join(home, `flows-${mark}.json`), 'flows');
    changed(this.commands.commands);
  }

  /** hello에 싣는 판들, 나눈 일의 사본을 다룰 줄 아는가 (parts, O4a) · 같은 테스트를 돌릴 줄 아는가 (checks, O4c) · 팀 사람의 허락을 아는가 (shares, O5b) · 원격 브랜치에서 사본을 만들 줄 아는가 (takes, O5c) · CI 실패를 고친 커밋을 올릴 줄 아는가 (follows, O6a) */
  get versions(): Record<string, string | boolean | string[]> {
    const commands = this.commands.version;
    return {
      ...(commands ? { commandsVersion: commands } : {}),
      notesVersion: this.notes.notes.version,
      featuresVersion: this.notes.features.version,
      apisVersion: this.sites.version,
      parts: true,
      checks: true,
      shares: true,
      takes: true,
      follows: true,
      ...(this.flows ? { flows: this.flows.ids } : {}),
    };
  }

  /** 앱별 사용법의 자취 · 배운 API를 보낼 길(끊기면 쌓는다). 새것 확인은 붙어 있을 때만 보낸다(now) */
  sendBy(
    send: (type: UpType, data: Readonly<Record<string, unknown>>) => void,
    now: FlowSend,
    permits: () => Permits | null,
  ): void {
    this.flows?.use(this.flowBook, now, permits);
    this.notes.send = (trail) => send('app.trail', trail);
    this.sites.sendBy((type, data) => send(type, data));
  }

  /** 서버의 commands · notes · features · apis면 바꾸고 true */
  take(msg: Envelope): boolean {
    if (this.flows?.take(msg)) return true;
    const version = msg.data.version as string;
    if (msg.type === 'notes') this.notes.notes.put(version, msg.data.notes as AppNote[]);
    else if (msg.type === 'features')
      this.notes.features.put(version, msg.data.features as AppFeature[]);
    else if (msg.type === 'commands')
      this.commands.put(version, msg.data.commands as BookCommand[]);
    else if (msg.type === 'apis') this.sites.take(version, msg.data.apis as SavedApi[]);
    else return false;
    return true;
  }
}
