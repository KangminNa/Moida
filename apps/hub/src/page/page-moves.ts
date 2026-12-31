import { DeskPolicy } from '../desktop/desk-policy';
import { HandError } from '../hands';
import { DRAGGED, type PageSpot } from './page-answer';
import { PageFiles } from './page-files';
import { PageHands } from './page-hands';
import type { PageRules } from './page-rules';
import type { PageView } from './page-view';

// 누르기 · 쓰기 밖의 동작 (docs/허브.md 8n-4장): 끌어서 옮기기, 파일 넣기, 그림으로 그린 표에 치기, 목록을 내리며 찾기

/** 이보다 긴 이름은 단추가 아니라 목록의 줄 · 글이다 (page-acts.ts와 같다) */
const NAME_MAX = 40;
/** 누른 뒤 파일 고르는 창이 열리기를 기다리는 시간 (ms) */
const PICK_MS = 1500;
/** 끌어다 놓으면 지워지는 자리 */
const BIN = /휴지통|쓰레기통|\b(trash|bin)\b/i;

/** 파일 칸에 든 파일의 수 */
const HELD = 'function () { return this.files ? this.files.length : null; }';

export class PageMoves {
  constructor(
    private readonly view: PageView,
    private readonly rules: PageRules,
    private readonly hands: PageHands,
    private readonly files: PageFiles,
    private readonly wait: (ms: number) => Promise<unknown>,
  ) {}

  /** 끌어서 옮기기. 지우는 자리로 끄는 것은 묻는다 */
  async drag(at: PageSpot, into: PageSpot) {
    const from = await this.rules.spot(at);
    const to = await this.rules.spot(into);
    for (const item of [from, to]) await this.rules.site(item.url);
    const names = [from, to].map((item) => item.name || item.text);
    const risky = names.find(
      (n) => n.length <= NAME_MAX && (DeskPolicy.riskyName(n) || BIN.test(n)),
    );
    if (risky) {
      await this.rules.ask(`"${names[0]}"을(를) "${names[1]}"(으)로 끌어서 옮기기`, risky);
      for (const item of [from, to]) await this.rules.again(item);
    }
    await this.hands.drag(from, to);
    return {
      text: `"${names[0]}"을(를) "${names[1]}"(으)로 끌어서 놓음`,
      name: names.join(DRAGGED),
    };
  }

  /** 파일 넣기. 단추면 눌러서 파일 고르는 창이 열리는 칸을 알아낸다 (창은 뜨지 않는다) */
  async file(at: PageSpot, paths: readonly string[]) {
    const item = await this.rules.spot(at);
    await this.rules.site(item.url);
    const { tab } = this.view;
    const files = await this.files.checked(paths);
    await this.files.ask(files, item.url || (await tab.url()), item);
    await this.rules.again(item);
    let id = item.id;
    if (item.kind !== 'file') {
      tab.picking = null;
      await this.hands.click(item);
      for (let ms = 0; tab.picking === null && ms < PICK_MS; ms += 50) await this.wait(50);
      if (tab.picking === null)
        throw new HandError(
          'not_found',
          `${PageHands.label(item)}은 파일을 고르는 단추가 아닙니다`,
        );
      id = tab.picking;
    }
    await tab.on(id, 'DOM.setFileInputFiles', { files });
    // 받자마자 칸을 비우는 페이지도 있다: 비어 있으면 실패라 하지 않고 확인하라고만 한다
    const held = await tab.call(id, item.frame, HELD, []).catch(() => null);
    const names = PageFiles.names(files);
    this.rules.wrote();
    this.rules.written.set('파일', names);
    return {
      text: `"${item.name}"에 파일 ${names} 넣음${held === 0 ? '. 칸이 비어 있습니다: 파일 이름이 페이지에 보이는지 확인합니다' : ''}`,
      name: item.name,
    };
  }

  /** 커서가 있는 곳에 친다. 그림으로 그린 표의 Enter는 다음 줄이지만 보내기일 수도 있어 한 번 묻는다 */
  async letters(text: string) {
    await this.rules.site();
    if (!this.rules.board)
      throw new HandError('not_found', 'type은 그림을 먼저 누른 뒤에 씁니다. 칸에는 fill로 씁니다');
    await this.rules.steady();
    this.rules.wrote();
    this.rules.written.set('', text);
    if (text.includes('\n')) await this.rules.enter('');
    // Tab 뒤에는 커서가 어디 있는지 다시 본다
    for (const part of text.split(/(?<=\t)/)) {
      if (part !== text) await this.rules.steady();
      await this.hands.letters(part);
    }
    this.rules.typed = '';
    return { text: `글 ${text.length}자 침`, name: '' };
  }

  async scroll(at: PageSpot | null, find: string, up: boolean) {
    const item = at === null ? null : await this.rules.spot(at);
    await this.rules.site(item?.url);
    const { found, end } = await this.hands.wheel(item, find, up);
    const way = up ? '올림' : '내림';
    if (!find) return { text: `목록을 ${way}${end ? '. 더 없습니다' : ''}`, name: '' };
    const lines = this.view.find(find);
    const no = end
      ? '끝까지 봤지만 새로 나온 줄이 없습니다'
      : '아직 안 나왔습니다. 더 굴리려면 다시 scroll';
    return { text: `목록을 ${way}. "${find}": ${found ? '나왔습니다' : no}\n${lines}\n`, name: '' };
  }
}
