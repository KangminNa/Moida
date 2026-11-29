// 첫 화면 소개의 "직접 돌려 보기" 칸과 머리의 GitHub 링크가 쓰는 소스 코드 주소 (2026-11-29).
// 주소는 콘솔 › 사이트의 "소스 코드 주소"(서버 설정 site.source)이고 코드에 박지 않는다. 비우면 링크를 숨긴다.

/** 소스 코드 주소에서 나온 링크들 */
export type SourceLinks = {
  /** 저장소 주소 (새 탭으로 여는 링크) */
  repo: string;
  /** 화면에 적는 주소 (https:// 없이) */
  label: string;
  /** git clone에 넣는 주소 */
  clone: string;
  /** GitHub 저장소일 때만 문서 파일의 주소. 아니면 null */
  docs: ((file: string) => string) | null;
};

/** 문서 칸의 링크 (파일은 저장소의 docs/ 아래) */
export const INTRO_DOCS: readonly { file: string; label: string }[] = [
  { file: '기획서.md', label: '기획서' },
  { file: '스토어.md', label: '앱 플랫폼' },
  { file: '앱함수.md', label: '앱 함수' },
  { file: 'API설계.md', label: 'API · MCP' },
];

/** https 주소만 받는다 (서버도 같은 규칙으로 저장하지만, 화면에서 한 번 더 걸러 엉뚱한 링크를 만들지 않는다) */
export function sourceLinks(url: string | null | undefined): SourceLinks | null {
  if (!url || !URL.canParse(url)) return null;
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.search || parsed.hash) return null;
  const repo = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '').replace(/\.git$/, '');
  const parts = parsed.pathname.split('/').filter(Boolean);
  const github = parsed.hostname === 'github.com' && parts.length === 2;
  return {
    repo,
    label: repo.replace(/^https:\/\//, ''),
    clone: github ? `${repo}.git` : repo,
    docs: github ? (file: string) => `${repo}/blob/main/docs/${encodeURIComponent(file)}` : null,
  };
}
