import type { PageItem } from './page-shapes';
import type { PageTab } from './page-tab';
import { PageLost } from './page-wire';

type Quad = readonly number[];

/** 찍은 사진의 긴 변 (px) */
const PHOTO_SIDE = 96;
const PHOTO_ZOOM = 4;

/** 아이콘 하나만 찍은 작은 JPEG (base64). 화면 밖이거나 사라졌으면 null (docs/허브.md 8n-2장) */
export async function shootIcon(tab: PageTab, item: PageItem): Promise<string | null> {
  try {
    const { quads } = await tab.send<{ quads: Quad[] }>('DOM.getContentQuads', {
      backendNodeId: item.id,
    });
    const [q] = quads;
    if (!q) return null;
    const xs = [q[0], q[2], q[4], q[6]].map(Number);
    const ys = [q[1], q[3], q[5], q[7]].map(Number);
    const [x, y] = [Math.min(...xs), Math.min(...ys)];
    const [width, height] = [Math.max(...xs) - x, Math.max(...ys) - y];
    const { cssVisualViewport: at } = await tab.send<{
      cssVisualViewport: {
        pageX: number;
        pageY: number;
        clientWidth: number;
        clientHeight: number;
      };
    }>('Page.getLayoutMetrics');
    if (width < 4 || height < 4 || x < 0 || y < 0) return null;
    if (x + width > at.clientWidth || y + height > at.clientHeight) return null;
    const { data } = await tab.send<{ data: string }>('Page.captureScreenshot', {
      format: 'jpeg',
      quality: 80,
      clip: {
        ...{ x: x + at.pageX, y: y + at.pageY, width, height },
        scale: Math.min(PHOTO_ZOOM, PHOTO_SIDE / Math.max(width, height)),
      },
    });
    return data;
  } catch (error) {
    if (error instanceof PageLost) throw error;
    return null;
  }
}
