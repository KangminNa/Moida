import { HandError } from '../hands';
import { PageLost } from '../page/page-wire';
import { BlankBrowsers } from './blank-browser';
import { browserExe } from './browser-exe';
import { type Photo, SHOT_SIZES, ShotPage } from './shot-page';

// 페이지를 찍는다 (docs/허브.md 5d-3장). 찍을 때마다 빈 브라우저를 새로 띄우고 지운다
export class PageCamera {
  private line: Promise<unknown> = Promise.resolve();
  private readonly browsers: BlankBrowsers;

  constructor(exe: () => string | null = browserExe) {
    this.browsers = new BlankBrowsers(exe);
  }

  /** 크기마다 한 장. 한 번에 하나씩 찍는다 */
  shoot(url: string, signal: AbortSignal): Promise<Photo[]> {
    const next = this.line.then(() => this.run(url, signal));
    this.line = next.catch(() => {});
    return next;
  }

  /** 앱이 꺼진다 */
  close(): void {
    this.browsers.closeAll();
  }

  private async run(url: string, signal: AbortSignal): Promise<Photo[]> {
    const { wire, close } = await this.browsers.start(signal);
    const halt = () => wire.close();
    signal.addEventListener('abort', halt);
    try {
      const photos: Photo[] = [];
      for (const size of SHOT_SIZES) photos.push(await ShotPage.take(wire, url, size, signal));
      return photos;
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof PageLost)
        throw new HandError('timeout', '페이지가 답하지 않아 찍지 못했어요');
      throw error;
    } finally {
      signal.removeEventListener('abort', halt);
      await close();
    }
  }
}
