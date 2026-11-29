import type { SpeedView } from './screen-speed';

// 서버 브라우저 화면의 지금 상태 한 줄 (2026-11-14): 보는 중 · 멈춤(이 창이 가려져 그리지 않음) · 꺼짐(이유).
// 꺼져 있으면 화면은 10초마다만 다시 연다. "다시 보기"는 바로 다시 연다.
// 보는 중이면 반응 속도를 함께 보인다 (2026-11-29): 반응(누른 뒤 새 그림까지) · 초당 그림 · 그림 크기.
// 자세한 것(받는 길 · 서버 대기 · Chrome→서버 · 그리기 · 건너뛴 그림)은 줄에 올리면 보인다. 관리자의 콘솔에만 있다.

function detailOf(speed: SpeedView, way: 'stream' | 'poll'): string {
  const ms = (value: number | null) => (value === null ? '-' : `${value}ms`);
  return [
    `받는 길 ${way === 'stream' ? '흘려받기(SSE)' : '긴 물음'}`,
    `서버 대기 ${ms(speed.heldMs)}`,
    speed.chromeMs === null ? '그림 서버가 찍어서 대신' : `Chrome→서버 ${ms(speed.chromeMs)}`,
    `그리기 ${ms(speed.drawMs)}`,
    `건너뛴 그림 ${speed.skipped}`,
  ].join(' · ');
}

export function ScreenStatus({
  problem,
  hidden,
  speed,
  way,
  retry,
}: {
  problem: string | null;
  hidden: boolean;
  speed: SpeedView | null;
  way: 'stream' | 'poll';
  retry: () => void;
}) {
  if (problem)
    return (
      <div className="row" role="status">
        <p className="error">꺼짐: {problem}</p>
        <button type="button" className="ghost small" onClick={retry}>
          다시 보기
        </button>
      </div>
    );
  if (hidden || !speed)
    return (
      <p className="note" role="status">
        {hidden ? '멈춤 (창이 가려짐)' : '보는 중'}
      </p>
    );
  const parts = [
    speed.reaction === null ? null : `반응 ${speed.reaction}ms`,
    `${speed.perSecond}장/초`,
    `${speed.kb}KB`,
  ].filter(Boolean);
  // 숫자는 그림마다 바뀌어 읽어 주는 자리(role=status) 밖에 둔다
  return (
    <p className="note">
      <span role="status">보는 중</span>
      <span title={detailOf(speed, way)}> · {parts.join(' · ')}</span>
    </p>
  );
}
