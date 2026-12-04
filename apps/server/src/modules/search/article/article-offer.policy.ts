// 글 캐시 고르기 (docs/검색.md 13b ⑥, 서버, AI 없음): 모집단이 정해진 뒤 무엇을 보여 줄지.
//   빈 모집단 → empty (세지 않음), 1~2장 → thin (글을 쓰지 않음, 가입한 사람은 요청 글을 고를 수 있다. 13e)
//   남은 횟수 없음(이번 주에 같은 질문을 이미 센 것도 아님) → quota (429 quota_exceeded)
//   같은 key + 같은 해시의 글 → ready (토큰 0, 몫을 센다)
//   같은 모집단에 도는 글 일 → writing (그 글 일을 기다린다)
//   공간의 하루 새 글 일 한도 → limit (카드 목록만, 세지 않음)
//   같은 key의 앞 글이 14일 안 → diff (앞 글 + 바뀐 카드만), 아니면 new

/** 고른 길 */
export type OfferStep = 'empty' | 'thin' | 'quota' | 'ready' | 'writing' | 'limit' | 'diff' | 'new';

// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳
export class ArticleOffer {
  /** 이만큼 이하면 글을 쓰지 않는다 (요청 글로 모은다) */
  static readonly THIN_MAX = 2;

  static next(facts: {
    size: number;
    /** 낼 몫: 관리자는 owner, 이미 셌으면 counted, 없으면 null */
    pay: 'owner' | 'counted' | 'free' | 'weekly' | null;
    cached: boolean;
    running: boolean;
    room: boolean;
    /** 같은 key의 앞 글이 차이 고치기를 할 만큼 새로운가 (없으면 false) */
    baseFresh: boolean;
  }): OfferStep {
    if (facts.size === 0) return 'empty';
    if (facts.size <= ArticleOffer.THIN_MAX) return 'thin';
    if (facts.pay === null) return 'quota';
    if (facts.cached) return 'ready';
    if (facts.running) return 'writing';
    if (!facts.room) return 'limit';
    return facts.baseFresh ? 'diff' : 'new';
  }
}
