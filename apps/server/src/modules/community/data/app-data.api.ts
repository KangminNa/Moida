import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { type Actor, CurrentActor, type HttpRequest, type HttpResponse } from '../../platform';
import { MemberGuard } from '../guard/member.guard';
import { MemberPlace } from '../member/member.input';
import {
  AdminAppInput,
  AdminDataInput,
  AdminRowHistoryInput,
  AdminRowInput,
  AdminRowStatusInput,
  AdminRowsInput,
  DataEditInput,
  DataListInput,
  DataRowInput,
  DataWriteInput,
  FeedInput,
  PreviewTicketInput,
  PublishRowInput,
} from './app-data.input';
import { AppDataQuery } from './app-data.query';
import { AppDataService } from './app-data.service';
import type {
  AppFeedView,
  AppRowFoundView,
  AppRowHistoryView,
  AppRowsAddedView,
  AppRowsView,
  AppRowView,
  AppTablesView,
} from './app-data.view';
import { AppRowQuery } from './app-row.query';
import { AppRowPublishService } from './app-row-publish.service';

// 앱 데이터 (스토어 12.4). 앱 도메인에서만 (기본 도메인은 404). 표 · 칸은 그 앱의 보이는 버전이 moida.json에 선언한 것.
//   GET    api/community/data/:table?<칸>=<연산>.<값>&order=&limit=&offset=   줄 읽기 (읽기 규칙은 DB가 거른다)
//   POST   api/community/data/:table           줄 만들기 { 칸: 값 } (회원, 쓰기 규칙 member · owner)
//   PATCH  api/community/data/:table/:id       자기 줄 고치기 { 칸: 값 } (쓰기 규칙 owner)
//   DELETE api/community/data/:table/:id       자기 줄 지우기 (쓰기 규칙 owner)
@Controller('api/community/data')
@UseGuards(MemberGuard)
export class AppDataController {
  constructor(
    private readonly query: AppDataQuery,
    private readonly data: AppDataService,
  ) {}

  @Get(':table')
  list(
    @CurrentActor() actor: Actor,
    @Param('table') table: string,
    @Req() req: HttpRequest,
  ): Promise<AppRowsView> {
    return this.query.list(actor, MemberPlace.from(req), DataListInput.from(table, req.query));
  }

  @Post(':table')
  @HttpCode(201)
  insert(
    @CurrentActor() actor: Actor,
    @Param('table') table: string,
    @Body() body: unknown,
    @Req() req: HttpRequest,
  ): Promise<AppRowView> {
    return this.data.insert(actor, MemberPlace.from(req), DataWriteInput.from(table, body));
  }

  @Patch(':table/:id')
  update(
    @CurrentActor() actor: Actor,
    @Param('table') table: string,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: HttpRequest,
  ): Promise<AppRowView> {
    return this.data.update(actor, MemberPlace.from(req), DataEditInput.from(table, id, body));
  }

  @Delete(':table/:id')
  @HttpCode(204)
  delete(
    @CurrentActor() actor: Actor,
    @Param('table') table: string,
    @Param('id') id: string,
    @Req() req: HttpRequest,
  ): Promise<void> {
    return this.data.delete(actor, MemberPlace.from(req), DataRowInput.from(table, id));
  }
}

// 앱 데이터 관리 (스토어 12.4 · 12.5). 관리자만, 기본 도메인에서만 (앱 도메인에서는 HostGate가 admin/을 열지 않는다).
//   GET    api/community/admin/:appId/data                 표 목록 (선언 · 줄 수)
//   GET    api/community/admin/:appId/data/:table          줄 읽기 (모든 줄, 조건 · 정렬은 회원 쪽과 같다)
//   POST   api/community/admin/:appId/data/:table          줄 넣기 { rows: [{ 칸: 값 }] }
//   DELETE api/community/admin/:appId/data/:table/:id      줄 지우기
//   PATCH  api/community/admin/:appId/data/:table/:id/status { status }  공개하는 표의 줄 공개 · 내리기 (draft · published)
//   GET    api/community/admin/:appId/data/:table/:id/history  줄 하나의 기록 (history를 켠 표, 최근 50개)
//   GET    api/community/admin/:appId/export               앱 데이터 · 회원 내보내기 (zip)
@Controller('api/community/admin/:appId')
export class AppDataAdminController {
  constructor(
    private readonly query: AppDataQuery,
    private readonly data: AppDataService,
    private readonly publish: AppRowPublishService,
    private readonly rowQuery: AppRowQuery,
  ) {}

  @Get('data/:table/:id/history')
  history(
    @CurrentActor() actor: Actor,
    @Param('appId') appId: string,
    @Param('table') table: string,
    @Param('id') id: string,
  ): Promise<AppRowHistoryView> {
    return this.rowQuery.history(actor, AdminRowHistoryInput.from(appId, table, id));
  }

  @Get('data')
  tables(@CurrentActor() actor: Actor, @Param('appId') appId: string): Promise<AppTablesView> {
    return this.query.tables(actor, AdminAppInput.from(appId));
  }

  @Get('data/:table')
  rows(
    @CurrentActor() actor: Actor,
    @Param('appId') appId: string,
    @Param('table') table: string,
    @Query() query: unknown,
  ): Promise<AppRowsView> {
    return this.query.adminRows(actor, AdminDataInput.from(appId, table, query));
  }

  @Post('data/:table')
  @HttpCode(201)
  add(
    @CurrentActor() actor: Actor,
    @Param('appId') appId: string,
    @Param('table') table: string,
    @Body() body: unknown,
  ): Promise<AppRowsAddedView> {
    return this.data.addRows(actor, AdminRowsInput.from(appId, table, body));
  }

  @Delete('data/:table/:id')
  @HttpCode(204)
  remove(
    @CurrentActor() actor: Actor,
    @Param('appId') appId: string,
    @Param('table') table: string,
    @Param('id') id: string,
  ): Promise<void> {
    return this.data.removeRow(actor, AdminRowInput.from(appId, table, id));
  }

  @Patch('data/:table/:id/status')
  @HttpCode(204)
  status(
    @CurrentActor() actor: Actor,
    @Param('appId') appId: string,
    @Param('table') table: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<void> {
    return this.publish.setStatus(actor, AdminRowStatusInput.from(appId, table, id, body));
  }

  @Get('export')
  async export(
    @CurrentActor() actor: Actor,
    @Param('appId') appId: string,
    @Res({ passthrough: true }) res: HttpResponse,
  ): Promise<StreamableFile> {
    const file = await this.query.export(actor, AdminAppInput.from(appId), new Date());
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(file.bytes, {
      type: 'application/zip',
      disposition: `attachment; filename="${file.fileName}"`,
      length: file.bytes.length,
    });
  }
}

// 방문자 읽기 (Moida 2 S5a · S5b, 블로그 → 앱): 누구나, 기본 도메인. 웹이 앱 화면(/<앱>/_/rows · rss.xml)에 넘긴다.
//   GET api/community/feed/:appId           feed를 선언한 표의 공개한 줄 20개 (처음 공개한 때의 최근 것부터)
//   GET api/community/rows/:appId/:table    누구나 읽는 표의 줄 (조건 · 정렬 · 개수는 회원 쪽과 같다, 공개하는 표는 공개한 줄만)
//   GET api/community/rows/preview/:ticket/:table   미리 보기 토큰의 앱 (비공개 앱도), 방문자와 같은 줄 (S5 남은 일)
@Controller('api/community')
export class AppFeedController {
  constructor(private readonly rows: AppRowQuery) {}

  @Get('feed/:appId')
  feed(@CurrentActor() actor: Actor, @Param('appId') appId: string): Promise<AppFeedView> {
    return this.rows.feed(actor, FeedInput.from(appId));
  }

  @Get('rows/preview/:ticket/:table')
  preview(
    @CurrentActor() actor: Actor,
    @Param('ticket') ticket: string,
    @Param('table') table: string,
    @Query() query: unknown,
  ): Promise<AppRowsView> {
    return this.rows.previewList(
      actor,
      PreviewTicketInput.from(ticket).ticket,
      DataListInput.from(table, query),
    );
  }

  @Get('rows/:appId/:table')
  list(
    @CurrentActor() actor: Actor,
    @Param('appId') appId: string,
    @Param('table') table: string,
    @Query() query: unknown,
  ): Promise<AppRowsView> {
    return this.rows.publicList(
      actor,
      FeedInput.from(appId).appId,
      DataListInput.from(table, query),
    );
  }
}

// 관리자: 공개하는 표의 줄 하나를 id로 (Moida 2 S5c, 승인 화면이 공개할 글(app.row.publish의 대상)을 보인다)
//   GET api/community/admin/rows/:rowId
@Controller('api/community/admin/rows')
export class AppRowAdminController {
  constructor(private readonly rows: AppRowQuery) {}

  @Get(':rowId')
  row(@CurrentActor() actor: Actor, @Param('rowId') rowId: string): Promise<AppRowFoundView> {
    return this.rows.adminRow(actor, PublishRowInput.from({ row_id: rowId }).rowId);
  }
}
