import { Icon } from '../_ui/Icon';
import type { PublicApp } from './types';

// 앱 아이콘 (스토어 1-4): 앱마다 올린 그림, 없으면 선 아이콘 (회원 글을 받는 앱은 대화, 그 밖은 사이트. 2026-11-28 앱 종류로
// 나누지 않는다). size는 앱 목록의 타일 · 머리의 작은 것
export function AppIcon({ app, size }: { app: PublicApp; size: 'tile' | 'small' }) {
  return (
    <span className={`app-icon ${size}`} aria-hidden="true">
      {app.iconUrl ? (
        // biome-ignore lint/performance/noImgElement: 작은 그림 하나라 Next의 이미지 최적화를 거치지 않는다
        <img src={app.iconUrl} alt="" />
      ) : (
        <Icon name={app.community ? 'chat' : 'site'} />
      )}
    </span>
  );
}
