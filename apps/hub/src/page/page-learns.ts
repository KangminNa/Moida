import type { HubTeach } from '../teach/hub-teach';
import type { IconTeach } from './icon-teach';

/** 사람이 이 컴퓨터에 알려 주는 것: 아이콘 이름 (8n-2장) · 한 번 보여 준 일 (8r-2장) */
export interface PageLearns {
  readonly icons: Pick<IconTeach, 'taken'>;
  readonly teach: Pick<HubTeach, 'start' | 'items' | 'fix'>;
}
