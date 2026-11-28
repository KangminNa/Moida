// 점 · 선으로 그린 그림 (회원 글을 받는 앱은 모임, 그 밖은 글). 앱 카드(AppsDeck)에서 아직 보일 글이 없을 때 그 자리를 채운다.
// 앱 종류로 나누지 않는다 (2026-11-28): 회원 글은 선언서의 community. 색은 글자색(currentColor)을 따른다: 밝은 카드 위에서는 어둡게

export function AppArt({ community }: { community: boolean }) {
  if (community)
    return (
      <span className="fd-art" aria-hidden="true">
        <span className="fd-ring" style={{ transform: 'translate(-24%, -14%)' }} />
        <span className="fd-ring" style={{ transform: 'translate(24%, -14%)' }} />
        <span className="fd-ring fd-dots" style={{ transform: 'translate(0, 22%)' }} />
      </span>
    );
  return (
    <span className="fd-art" aria-hidden="true">
      <span className="fd-text">
        <span className="fd-dots fd-photo" />
        {[100, 84, 92, 56].map((w) => (
          <span key={w} className="fd-ln" style={{ width: `${w}%` }} />
        ))}
      </span>
    </span>
  );
}
