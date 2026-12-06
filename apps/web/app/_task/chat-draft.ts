// 대화로 맡기기 (2026-11-28 정리): 콘솔 곳곳의 "맡기기"는 일을 바로 만들지 않고(POST /api/tasks), 지시 글 · 참조를
// 채운 새 대화를 연다. 대표가 받아 에이전트에게 나눠 맡긴다. 주소는 /admin/chat?draft=<글>&refs=<JSON> (새 대화, 콘솔 K1)

/** 대화의 참조로 넣을 수 있는 것 (서버 TaskRefs.KINDS 중 주소가 아닌 것) */
const KINDS = ['wiki', 'session', 'post', 'page', 'output'] as const;
/** 한 번에 실을 참조 수 (서버 TaskRefs의 한도 안) */
const REFS_MAX = 10;
const TITLE_MAX = 200;
const TEXT_MAX = 4000;

export interface DraftRef {
  kind: (typeof KINDS)[number];
  id: string;
  title: string;
  /** 사진이면 미리보기로 (결과물만) */
  image?: boolean;
}

/** 새 대화를 이 글 · 참조로 채워 여는 주소 */
export function chatDraftHref(text: string, refs: readonly DraftRef[] = []): string {
  const query = new URLSearchParams({ draft: text.slice(0, TEXT_MAX) });
  if (refs.length > 0) query.set('refs', JSON.stringify(refs.slice(0, REFS_MAX)));
  return `/admin/chat?${query.toString()}`;
}

/** 주소의 값을 읽는다. 모양이 틀린 참조는 버린다 (주소는 누구나 만들 수 있다: 서버가 다시 확인한다) */
export function draftOf(raw: { draft?: string; refs?: string }): {
  text: string;
  refs: DraftRef[];
} {
  const text = (raw.draft ?? '').slice(0, TEXT_MAX);
  let parsed: unknown = [];
  try {
    parsed = raw.refs ? JSON.parse(raw.refs) : [];
  } catch {
    parsed = [];
  }
  const refs = (Array.isArray(parsed) ? parsed : [])
    .flatMap((r): DraftRef[] => {
      if (typeof r !== 'object' || r === null) return [];
      const { kind, id, title, image } = r as Record<string, unknown>;
      if (!KINDS.includes(kind as DraftRef['kind'])) return [];
      if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return [];
      const name = typeof title === 'string' ? title.slice(0, TITLE_MAX) : '';
      return [{ kind: kind as DraftRef['kind'], id, title: name || id, image: image === true }];
    })
    .slice(0, REFS_MAX);
  return { text, refs };
}
