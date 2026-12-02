import { SourceService } from './source/source.service';
import { LinkPreviewQuery } from './web/link-preview.query';
import { WebQuery } from './web/web.query';
import { WebPageGateway } from './web/web-page.gateway';

// 웹 읽기와 출처 장부 (task.module이 길어지지 않게 TaskTools처럼 목록만): 주소 읽기(read_url, 목줄은 WebReach) · 링크 미리보기 ·
// 출처 장부 쓰기(Moida 2 찾기: read_url이 읽은 페이지, 기능 패키지의 work.noteSource)
// biome-ignore lint/complexity/noStaticOnlyClass: 모듈에 펼칠 목록 하나
export class TaskSources {
  static readonly PROVIDERS = [WebPageGateway, WebQuery, LinkPreviewQuery, SourceService] as const;
}
