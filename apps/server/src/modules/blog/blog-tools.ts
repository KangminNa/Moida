import { Injectable } from '@nestjs/common';
import type { BaseTool, ToolTextBody } from '../platform';
import { AppCodeBaseTool, AppCodeUploadTool } from './app-code/app-code.tool';
import { BasketGetTool, KeepPageTool } from './basket/basket.tool';
import texts from './blog.tools.ko.json';
import { PageBaseTool } from './page/page.tool';

// blog가 AI에게 여는 MCP 도구 목록. 새 도구는 여기에만 더한다 (mcp 모듈은 모듈별 목록을 모으기만 한다).
// 글 도구(blog_posts · blog_get_post · blog_save_draft · blog_menus)는 2026-12-02(Moida 2 S5c)에 없앴다: 글은 앱 표의 줄이다
// (community의 app_rows · app_row_save · app_row_publish)
@Injectable()
export class BlogTools {
  readonly tools: readonly BaseTool[];
  /** 도구의 설명 · 칸 설명 (AI가 읽는 글). 코드가 아니라 설명서 파일이 기본이다 */
  readonly texts: Readonly<Record<string, ToolTextBody>> = texts;

  constructor(
    basketGet: BasketGetTool,
    keepPage: KeepPageTool,
    pageBase: PageBaseTool,
    appCodeBase: AppCodeBaseTool,
    appCodeUpload: AppCodeUploadTool,
  ) {
    this.tools = [basketGet, keepPage, pageBase, appCodeBase, appCodeUpload];
  }
}
