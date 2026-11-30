'use client';

import { NewTabLink } from '../_ui/NewTabLink';
import type { BrowserClick } from './types';

// 승인 뒤 파일 올리기 (2026-11-30): AI가 파일 칸 앞에서 멈추면 올릴 파일을 여기서 본다.
// 그림은 작게 미리 보고, 나머지는 이름 · 크기로. 승인하면 러너(AI 없음)가 같은 칸인지 다시 보고 넣는다
const size = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)}MB`
    : `${Math.max(1, Math.round(bytes / 1024))}KB`;

export function ClickFiles({ click }: { click: BrowserClick }) {
  const files = click.files;
  if (!files) return null;
  const images = files.filter((f) => f.mime.startsWith('image/'));
  return (
    <section className="stack" aria-label="올릴 파일">
      <b>올릴 파일 {files.length}개</b>
      {images.length > 0 && (
        <ul className="photo-thumbs">
          {images.map((f) => (
            <li key={f.outputId}>
              {/* biome-ignore lint/performance/noImgElement: 관리자만 보는 결과물 그림이라 Next의 이미지 최적화를 거치지 않는다 */}
              <img src={`/api/outputs/${f.outputId}/file?inline=1`} alt={f.name} loading="lazy" />
            </li>
          ))}
        </ul>
      )}
      <ul className="list">
        {files.map((f) => (
          <li key={f.outputId} className="label-mono">
            <NewTabLink href={`/api/outputs/${f.outputId}/file?view=1`}>{f.name}</NewTabLink> ·{' '}
            {size(f.size)}
          </li>
        ))}
      </ul>
    </section>
  );
}
