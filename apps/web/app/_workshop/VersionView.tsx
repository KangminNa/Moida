import { renderMarkdown } from '../_lib/markdown';
import type { ItemVersion } from './types';

/** 그림으로 바로 보이는 형식 */
const IMAGE = /^image\/(png|jpeg|gif|webp)$/;

// 버전 하나의 내용: 글은 마크다운으로, 그림은 그대로, HTML 시안은 격리한 틀(view=1: 서버의 sandbox CSP) 안에,
// 그 밖의 파일(PDF · 글 파일)은 새 탭으로 여는 링크. 파일은 GET api/room-versions/:id/file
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
