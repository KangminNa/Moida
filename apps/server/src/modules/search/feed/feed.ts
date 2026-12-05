import {
  BaseEntity,
  RuleViolation,
  SealedSecret,
  type SecretBox,
  TableEntity,
  ValueList,
} from '../../platform';
import { LetterClock } from '../letter/letter-clock.policy';
import { FEED_KIND, FEED_STATUS, type FeedNew, type FeedRow } from '../search.tables';
import { FeedView } from './feed.view';
import { FeedItems } from './feed-items.policy';

/** 관리자가 정하는 칸 */
export interface FeedSetup {
  readonly name: string;
  readonly url: string;
  readonly itemsPath: string;
  readonly fields: Readonly<Record<string, string>>;
  readonly kind: string;
  readonly sourceName: string;
  readonly license: string;
}

// API 수집 하나 (search.feeds, docs/검색.md 13f): 주제 칸 하나에 붙인 공공데이터 API. 매일 한 번 서버가 부른다 (AI 없음).
// 주소의 {key}는 서비스 키(서버 키로 잠근 값, 원칙 8: 화면 · AI · 기록에 나가지 않는다), {date}는 오늘(Asia/Seoul) YYYYMMDD.
// https 주소만, 그 밖의 칸 모양은 FeedItems가 본다
export class Feed extends TableEntity<FeedRow, FeedNew> {
  static readonly KEY_MAX = 1_000;

  static open(
    spaceId: string,
    topicId: string,
    setup: FeedSetup,
    key: string | null,
    box: SecretBox,
  ): Feed {
    const feed = new Feed(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        topic_id: topicId,
        name: '',
        url: '',
        fields: {},
        kind: 'notice',
        source_name: '',
        status: 'active',
      },
      true,
    );
    feed.setUp(setup);
    if (key !== null) feed.replaceKey(key, box);
    feed.assertKeyed();
    return feed;
  }

  static restore(row: FeedRow): Feed {
    return new Feed(row);
  }

  get topicId(): string {
    return this.row.topic_id;
  }

  get status(): FeedRow['status'] {
    return this.row.status;
  }

  /** 칸 맞추기 (읽기만) */
  get fields(): Readonly<Record<string, string>> {
    return this.row.fields as Record<string, string>;
  }

  get itemsPath(): string {
    return this.row.items_path;
  }

  get kind(): FeedRow['kind'] {
    return this.row.kind;
  }

  get sourceName(): string {
    return this.row.source_name;
  }

  get license(): string {
    return this.row.license;
  }

  /** 관리자가 칸을 바꾼다 */
  setUp(setup: FeedSetup): void {
    const name = setup.name.replace(/\s+/g, ' ').trim();
    if (name.length === 0 || name.length > 60) throw new RuleViolation('이름은 1~60자예요');
    if (!ValueList.has(FEED_KIND, setup.kind))
      throw new RuleViolation(`종류는 ${FEED_KIND.join(' · ')} 중 하나예요`);
    Feed.assertUrl(setup.url);
    FeedItems.assertFields(setup.fields);
    const sourceName = setup.sourceName.trim();
    if (sourceName.length === 0 || sourceName.length > 200)
      throw new RuleViolation('출처 이름은 1~200자예요');
    this.put('name', name);
    this.put('url', setup.url.trim());
    this.put('items_path', setup.itemsPath.trim());
    this.put('fields', { ...setup.fields });
    this.put('kind', setup.kind as FeedRow['kind']);
    this.put('source_name', sourceName);
    this.put('license', setup.license.trim().slice(0, 60));
  }

  /** 서비스 키를 바꾼다 (빈 글이면 지운다) */
  replaceKey(key: string, box: SecretBox): void {
    const value = key.trim();
    if (value.length > Feed.KEY_MAX)
      throw new RuleViolation(`서비스 키는 ${Feed.KEY_MAX}자까지예요`);
    const sealed = value === '' ? null : box.seal(value);
    this.put('key_ciphertext', sealed?.ciphertext ?? null);
    this.put('key_nonce', sealed?.nonce ?? null);
  }

  /** 켜기 · 멈추기 */
  change(status: string): void {
    if (!ValueList.has(FEED_STATUS, status))
      throw new RuleViolation(`상태는 ${FEED_STATUS.join(' · ')} 중 하나예요`);
    this.put('status', status);
  }

  /** 오늘 이미 돌았나 */
  ranOn(slot: string): boolean {
    return this.row.last_slot === slot;
  }

  /** 부를 주소 (서비스 키를 푼다: 트랜잭션 밖 · 기록에 남기지 않는다) */
  address(box: SecretBox, now: Date): string {
    const key =
      this.row.key_ciphertext && this.row.key_nonce
        ? box.open(new SealedSecret(this.row.key_ciphertext, this.row.key_nonce))
        : '';
    return this.row.url
      .replaceAll('{key}', encodeURIComponent(key))
      .replaceAll('{date}', LetterClock.slot(now).replaceAll('-', ''));
  }

  /** 한 번 돈 결과 */
  ran(now: Date, cards: number, error: string): void {
    this.put('last_slot', LetterClock.slot(now));
    this.put('last_run_at', now);
    this.put('last_cards', cards);
    this.put('last_error', error.slice(0, 300));
  }

  /** 서버 키를 바꾼 뒤 다시 잠근다. 바꿨으면 true */
  reseal(box: SecretBox): boolean {
    if (!this.row.key_ciphertext || !this.row.key_nonce) return false;
    const resealed = box.reseal(new SealedSecret(this.row.key_ciphertext, this.row.key_nonce));
    if (resealed === null) return false;
    this.put('key_ciphertext', resealed.ciphertext);
    this.put('key_nonce', resealed.nonce);
    return true;
  }

  view(topic: { category: string; region: string } | null = null): FeedView {
    return new FeedView(this.row, topic);
  }

  /** 주소에 {key}가 있으면 키가 있어야 한다 (칸 · 키를 바꾼 뒤 부른다) */
  assertKeyed(): void {
    if (this.row.url.includes('{key}') && !this.row.key_ciphertext)
      throw new RuleViolation('주소에 {key}가 있으면 서비스 키를 넣어 주세요').because(
        'key_missing',
      );
  }

  private static assertUrl(value: string): void {
    let url: URL;
    try {
      url = new URL(value.trim().replaceAll('{key}', 'k').replaceAll('{date}', '20260101'));
    } catch {
      throw new RuleViolation('주소 모양이 아니에요');
    }
    if (url.protocol !== 'https:') throw new RuleViolation('https 주소만 받아요');
    if (value.length > 2000) throw new RuleViolation('주소는 2000자까지예요');
    if (url.username || url.password) throw new RuleViolation('주소에 계정을 넣지 않아요');
  }
}
