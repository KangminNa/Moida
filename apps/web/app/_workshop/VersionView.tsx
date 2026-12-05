import { renderMarkdown } from '../_lib/markdown';
import type { ItemVersion } from './types';

/** 그림으로 바로 보이는 형식 */
const IMAGE = /^image\/(png|jpeg|gif|webp)$/;

/** 바이트 → MB 한 자리 */
function mb(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

// 버전 하나의 내용: 글은 마크다운으로, 그림은 그대로, HTML 시안은 격리한 틀(view=1: 서버의 sandbox CSP) 안에,
// 그 밖의 파일(PDF · 글 파일)은 새 탭으로 여는 링크.
// Penpot 버전(W2d)은 썸네일과 .penpot 묶음 받기 (?part=source), 카드뉴스(W4b)는 장들을 가로로 (?page=N). 파일은 GET api/room-versions/:id/file
export function VersionView({ version, title }: { version: ItemVersion; title: string }) {
  const file = `/api/room-versions/${version.id}/file`;
  if (version.body !== null)
    return (
      <div
        className="prose"
        // biome-ignore lint/security/noDangerouslySetInnerHtml: renderMarkdown이 거른 HTML (사람이 쓴 글이라 ugc)
        dangerouslySetInnerHTML={{ __html: renderMarkdown(version.body, { ugc: true }) }}
      />
    );
  if (version.pages.length > 0)
    return (
      <ol className="card-strip" aria-label="카드뉴스의 장">
        {version.pages.map((p) => (
          <li key={p.page} className="stack">
            {/* biome-ignore lint/performance/noImgElement: 서버가 찍은 PNG를 그대로 본다 */}
            <img
              className="room-image"
              src={`${file}?page=${p.page}`}
              alt={`${title} ${p.page}장`}
              width={p.width}
              height={p.height}
            />
            <a className="ghost small" href={`${file}?page=${p.page}`} download>
              {p.page}장 받기 · {mb(p.bytes)}
            </a>
          </li>
        ))}
      </ol>
    );
  if (version.penpotRevn !== null)
    return (
      <div className="stack">
        {version.mime && IMAGE.test(version.mime) ? (
          // biome-ignore lint/performance/noImgElement: Penpot의 썸네일을 그대로 본다
          <img className="room-image" src={file} alt={title} />
        ) : (
          <p className="label-mono">미리 보기 없음</p>
        )}
        <a className="ghost" href={`${file}?part=source`} download>
          Penpot 파일 받기 (revn {version.penpotRevn} · {mb(version.sourceBytes)})
        </a>
      </div>
    );
  if (version.mime && IMAGE.test(version.mime))
    // biome-ignore lint/performance/noImgElement: 올린 그림을 원본 그대로 본다 (Next의 이미지 최적화를 거치지 않는다)
    return <img className="room-image" src={file} alt={title} />;
  if (version.mime === 'text/html')
    return (
      <iframe
        className="room-frame"
        title={title}
        src={`${file}?view=1`}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
      />
    );
  return (
    <a className="ghost" href={file} target="_blank" rel="noopener noreferrer">
      파일 열기
    </a>
  );
}
