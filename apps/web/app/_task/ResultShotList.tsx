import { NewTabLink } from '../_ui/NewTabLink';
import { shotLabel } from './result-shots';

// 러너가 찍은 결과 화면 (2026-11-29): 데스크톱 · 폰 그림을 나란히. 누르면 새 탭에서 원본 크기로 (서버의 view=1)
export function ResultShotList({ shots }: { shots: readonly { id: string; name: string }[] }) {
  if (shots.length === 0) return null;
  return (
    <ul className="chat-media" aria-label="결과 화면">
      {shots.map((o) => (
        <li key={o.id}>
          <NewTabLink href={`/api/outputs/${o.id}/file?view=1`}>
            {/* biome-ignore lint/performance/noImgElement: 서버가 내주는 결과물 파일이라 Next의 이미지 최적화를 거치지 않는다 */}
            <img
              src={`/api/outputs/${o.id}/file?inline=1`}
              alt={`결과 화면 ${shotLabel(o.name)}`}
              loading="lazy"
            />
          </NewTabLink>
          <span className="chat-media-name">결과 화면 · {shotLabel(o.name)}</span>
        </li>
      ))}
    </ul>
  );
}
