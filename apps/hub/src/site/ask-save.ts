import type { AppBridge } from '../app-bridge';
import type { SaveCard } from './site-apis';

const CONSENT_MS = 120_000;

/** 배운 API를 저장해도 되는지 앱 창에서 묻는다 (docs/허브.md 8o장). 시간이 지나면 거절과 같다 */
export async function askSave(bridge: AppBridge, card: SaveCard): Promise<boolean> {
  const said = await bridge.askWatch(
    {
      title: `${card.site}에서 읽는 방법을 저장할까요?`,
      fields: [
        { label: '대상', value: card.names.join(' · ') },
        { label: '조건', value: '이 사이트의 탭이 열려 있고 로그인된 동안, Moda에게 시켰을 때' },
        { label: '변화', value: '글을 읽으면 읽음으로 바뀌거나 조회 수가 오를 수 있어요' },
        {
          label: '주의',
          value:
            '사이트가 공식으로 준 방법이 아니에요. 회사 규정이나 약관에 어긋나지 않는지 확인해 주세요',
        },
      ],
    },
    CONSENT_MS,
  );
  return said === true;
}
