/**
 * 찾은 것 하나 (2026-12-12). 내용을 가진 모듈이 자기 찾기에서 돌려주는 모양이다 (기반과 모듈 사이의 약속, LibraryRow와 같은 방식).
 * snippet: 글 안에서 찾은 자리의 앞뒤 (제목에서만 찾았으면 null), href: 콘솔 안에서 그것을 여는 경로,
 * place: 놓인 곳의 이름 (폴더 · 프로젝트 · 작업, platform은 무엇인지 모른다)
 */
export interface FindHit {
  kind: string;
  id: string;
  title: string;
  snippet: string | null;
  at: Date;
  href: string;
  place: string | null;
}

/** 찾은 것들: 종류마다 최근 것부터 FindInput.PER_KIND개까지, 종류는 등록한 차례 */
export class FindView {
  constructor(
    private readonly q: string,
    private readonly hits: readonly FindHit[],
  ) {}

  toJSON() {
    return {
      q: this.q,
      items: this.hits.map((h) => ({
        kind: h.kind,
        id: h.id,
        title: h.title,
        snippet: h.snippet,
        at: h.at.toISOString(),
        href: h.href,
        place: h.place,
      })),
    };
  }
}
