import type { BookFile } from './book-file';
import type { IconLabel } from './label-book';

/** 누르면 나온 것 하나. 고르는 목록이면 고를 것까지 */
export interface MapSpot {
  readonly kind: 'press' | 'field' | 'select';
  readonly name: string;
  readonly options?: readonly string[];
}

/** 사이트의 한 자리: 처음 화면에서 path를 차례로 누르면 opens가 나온다 */
export interface MapPlace {
  readonly site: string;
  readonly path: readonly string[];
  readonly opens: readonly MapSpot[];
  readonly at: string;
}

/** 길 가운데 이름을 두지 않는 칸: 목록에서 이번 일에 맞는 줄을 누른다 */
export const ROW = '(목록의 줄)';

/** 사이트 하나에 두는 자리 · 모두 합친 자리 · 아이콘. 넘으면 오래 보지 않은 것부터 버린다 */
const SITE_MAX = 120;
const PLACES_MAX = 1000;
const ICONS_MAX = 300;
const OPENS_MAX = 40;
/** 모델에게 보이는 지도의 글자 수 */
const TEXT_MAX = 3500;

const same = (a: readonly string[], b: readonly string[]) => a.join('\n') === b.join('\n');

// 사이트 지도 (docs/허브.md 8n-6장): 일하면서 본 "이것을 누르면 이것이 나온다". 처음 하는 일도 나올 것의 이름을 알아
// 한 번에 이어서 적는다. 배운 순서처럼 이 컴퓨터에만 두고 서버로 보내지 않는다
export class MapBook {
  /** 바뀌면 앱 화면에 알린다 */
  changed: () => void = () => {};

  constructor(
    private readonly places: BookFile<MapPlace>,
    /** 그림을 보고 붙인 이름들. 다음에 같은 아이콘을 다시 묻지 않는다 */
    private readonly marks: BookFile<IconLabel>,
  ) {}

  get list(): readonly MapPlace[] {
    return this.places.list;
  }

  of(site: string): readonly MapPlace[] {
    return this.list.filter((p) => p.site === site);
  }

  icons(site: string): readonly IconLabel[] {
    return this.marks.list.filter((l) => l.site === site);
  }

  /** 이번에 본 자리들. 전에 본 것과 합친다 */
  saw(site: string, seen: readonly Pick<MapPlace, 'path' | 'opens'>[]): void {
    if (!site || seen.length === 0) return;
    const at = new Date().toISOString();
    let mine = this.of(site);
    for (const { path, opens } of seen) {
      const was = mine.find((p) => same(p.path, path));
      const old = (was?.opens ?? []).filter((o) => !opens.some((n) => n.name === o.name));
      const all = [...opens, ...old].slice(0, OPENS_MAX);
      mine = [{ site, path, opens: all, at }, ...mine.filter((p) => p !== was)];
    }
    this.put([...mine.slice(0, SITE_MAX), ...this.list.filter((p) => p.site !== site)]);
  }

  named(labels: readonly IconLabel[]): void {
    if (labels.length === 0) return;
    const rest = this.marks.list.filter(
      (l) => !labels.some((n) => n.site === l.site && n.mark.all === l.mark.all),
    );
    this.marks.put('local', [...labels, ...rest].slice(0, ICONS_MAX));
  }

  /** 틀린 이름: 사람이 아니라고 했거나 앱에서 지웠다 */
  unnamed(site: string, wrong: (label: IconLabel) => boolean): void {
    const rest = this.marks.list.filter((l) => l.site !== site || !wrong(l));
    if (rest.length < this.marks.list.length) this.marks.put('local', rest);
  }

  /** 지도에 있는데 그 자리에 없었다: 그 이름과 그 뒤의 자리를 지운다 */
  lost(site: string, path: readonly string[], name: string): void {
    const gone = [...path, name];
    const under = (p: MapPlace) => same(p.path.slice(0, gone.length), gone);
    const list = this.list.flatMap((p) => {
      if (p.site !== site) return [p];
      if (under(p)) return [];
      if (!same(p.path, path)) return [p];
      return [{ ...p, opens: p.opens.filter((o) => o.name !== name) }];
    });
    const count = (all: readonly MapPlace[]) => all.reduce((n, p) => n + 1 + p.opens.length, 0);
    if (count(list) < count(this.list)) this.put(list);
  }

  forget(site: string): void {
    this.marks.put(
      'local',
      this.marks.list.filter((l) => l.site !== site),
    );
    this.put(this.list.filter((p) => p.site !== site));
  }

  /** 모델에게 줄 글. 최근에 본 자리부터 되는 만큼, 길의 차례로 */
  lines(site: string): string {
    const rows: { key: string; text: string }[] = [];
    let room = TEXT_MAX;
    const mine = this.of(site);
    const been = new Set(mine.map((p) => p.path.join('\n')));
    for (const p of mine) {
      const text = MapBook.line(p, been);
      if (text.length > room) break;
      room -= text.length;
      rows.push({ key: p.path.join('\n'), text });
    }
    if (rows.length === 0) return '';
    rows.sort((a, b) => (a.key < b.key ? -1 : 1));
    return [
      '지도 (이 사이트에서 전에 본 것. 차례로 누르면 → 나온 것. ?는 아직 눌러 보지 않아 안에 무엇이 있는지 모르는 것):',
      ...rows.map((r) => r.text),
      '지도를 쓰기 전에 할 일이 말한 문서 · 메뉴의 이름이 지도에 그 글자로 있는지 봅니다. 이름이 있거나 할 일이 이름을 말하지 않았으면 지도를 받고 처음 내는 답의 say를 "지도에 있음:"으로, 이름을 말했는데 지도에 없으면 "지도에 없음:"으로 시작합니다. 없으면 그것이 들어 있을 ?를 누르는 데까지만 do에 적습니다',
    ].join('\n');
  }

  private static line({ path, opens }: MapPlace, been: ReadonlySet<string>): string {
    const of = (kind: MapSpot['kind']) => opens.filter((o) => o.kind === kind);
    const opened = (o: MapSpot) => been.has([...path, o.name].join('\n'));
    // 하나라도 눌러 본 자리는 메뉴다: 나머지는 모르는 곳이라고 적는다
    const menu = of('press').some(opened);
    const parts = [
      of('press')
        .map((o) => `"${o.name}"${menu && !opened(o) ? '?' : ''}`)
        .join(' '),
      ...of('field').map((o) => `칸 "${o.name}"`),
      ...of('select').map(
        (o) => `고르기 "${o.name}"${o.options ? `(${o.options.join(' · ')})` : ''}`,
      ),
    ];
    return `- ${path.map((n) => (n === ROW ? n : `"${n}"`)).join(' > ')} → ${parts.filter(Boolean).join(', ')}`;
  }

  private put(list: readonly MapPlace[]): void {
    this.places.put('local', list.slice(0, PLACES_MAX));
    this.changed();
  }
}
