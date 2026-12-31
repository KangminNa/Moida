import type { HubTalk } from './hub-talk';
import type { WorkItem } from './hub-works';
import type { JobPlace } from './job-press';
import type { TalkMore } from './talk-more';

// 앱의 코드 · 데스크톱 화면이 지금 열어 둔 작업 하나 (docs/허브.md 5d-2장). 작업의 목록은 HubWorks가, 대화는 HubTalk이 한다.
// O.D · 빠른 입력의 대화(quick)는 따로다: 화면에서 다른 작업을 열어도 거기서 하던 말이 바뀌지 않는다.
// 같은 작업을 양쪽에서 보면 한 대화를 함께 쓴다

export interface JobsNeeds {
  readonly quick: HubTalk;
  /** 새 대화 하나. 바뀌면 화면에 알리는 것까지 */
  readonly talk: () => HubTalk;
  /** 이 폴더의 사본에서 할 수 있나 (Workspaces.canCopy). 볼 수 없으면 null */
  readonly canCopy: (folder: string) => Promise<boolean | null>;
  /** 연 작업이 바뀌었다 */
  readonly show: (talk: HubTalk) => void;
}

export class HubJobs {
  private now: HubTalk;

  constructor(private readonly needs: JobsNeeds) {
    this.now = needs.talk();
  }

  get talk(): HubTalk {
    return this.now;
  }

  open(chatId: string | null): void {
    if (chatId !== null && this.now.view().chatId === chatId) {
      this.needs.show(this.now);
      return;
    }
    const shared = chatId !== null && this.needs.quick.view().chatId === chatId;
    this.put(shared ? this.needs.quick : this.needs.talk());
    if (chatId !== null && !shared) void this.now.load(chatId);
  }

  /** 말하기. 보냈으면 true. 보내는 사이 다른 작업을 열어도 보낸 것은 그대로 간다 */
  async send(text: string, redirect: boolean, wish: JobPlace, more?: TalkMore): Promise<boolean> {
    const talk = this.now;
    if (talk.view().chatId !== null) await talk.send(text, redirect, undefined, more);
    else {
      const copy = wish.folder === null ? false : await this.needs.canCopy(wish.folder);
      // 저장소인지 모르고 시작하면 원본을 바로 고치게 될 수 있다
      if (copy === null)
        return talk.refuse(
          '볼 수 없는 폴더예요. 멈춤을 풀었는지, 파일 쓰기 권한이 있는지 봐 주세요',
        );
      // 후보는 각자의 사본에서만 한다 (서버도 거절한다). 하나에게 맡기는 것으로 바꿔 보내지 않는다
      if (wish.rivals?.length && !copy)
        return talk.refuse('저장소인 폴더에서만 후보를 여럿 둘 수 있어요');
      const inCopy = copy && (wish.copy || Boolean(wish.rivals?.length));
      await talk.send(text, false, { ...wish, copy: inCopy }, more);
    }
    return talk.view().error === null;
  }

  /** 상태판을 받았다: 끝난 줄 알던 작업이 다시 돌면(웹 · CI에서 이어짐) 소식을 다시 받는다 */
  seen(items: readonly WorkItem[]): void {
    const { chatId, state } = this.now.view();
    if (chatId === null || (state !== 'done' && state !== 'failed')) return;
    const item = items.find((i) => i.chatId === chatId);
    if (item?.state === 'working' && item.at > this.now.endedAt) void this.now.load(chatId);
  }

  /** 로그아웃 */
  clear(): void {
    this.put(this.needs.talk());
  }

  private put(talk: HubTalk): void {
    if (this.now !== this.needs.quick) this.now.close();
    this.now = talk;
    this.needs.show(talk);
  }
}
