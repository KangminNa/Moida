import type { PageTab } from './page-tab';

/** 사람에게 보일 지금 화면 (data: 주소). 못 찍으면 null */
export async function pagePhoto(tab: Pick<PageTab, 'send'>): Promise<string | null> {
  const shot = await tab
    .send<{ data: string }>('Page.captureScreenshot', { format: 'jpeg', quality: 55 })
    .catch(() => null);
  return shot && `data:image/jpeg;base64,${shot.data}`;
}
