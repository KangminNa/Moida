import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { DriveFindInput, FileContentInput, PutDocInput } from './drive.input';
import { DrivePolicy } from './drive.policy';
import { DriveQuery } from './drive.query';
import type { DriveFileView, DriveListView, DriveReadView } from './drive.view';
import { DriveFileService } from './drive-file.service';

// 파일 MCP 도구 (파일 D4, 2026-12-11). 설명 · 칸 설명은 drive.tools.ko.json에.
// Moda와 역할 에이전트가 쓴다(작업 토큰만). AI는 문서(md)만 쓴다: 지우기 · 휴지통 · 옮기기 · 이름 바꾸기 · 폴더 만들기 · 올리기 도구는 없다 (원칙 7)

/** drive { folder_id?, project_id?, query? }: 폴더 안 (GET api/drive와 같은 모양), query면 이름으로 찾기 */
@Injectable()
export class DriveTool extends BaseTool {
  readonly name = 'drive';
  readonly scope = Actor.AGENT;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: {
      folder_id: { type: 'string', format: 'uuid' },
      project_id: { type: 'string', format: 'uuid' },
      query: { type: 'string', minLength: 1, maxLength: DriveFindInput.QUERY_MAX },
    },
  };

  constructor(private readonly query: DriveQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<DriveListView> {
    return this.query.find(actor, DriveFindInput.fromTool(raw));
  }
}

/** drive_read { file_id, revision? }: 파일 하나의 글 (문서는 md, 글자 파일은 그 글, 나머지는 정보만) */
@Injectable()
export class DriveReadTool extends BaseTool {
  readonly name = 'drive_read';
  readonly scope = Actor.AGENT;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: {
      file_id: { type: 'string', format: 'uuid' },
      revision: { type: 'integer', minimum: 1 },
    },
    required: ['file_id'],
  };

  constructor(private readonly query: DriveQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<DriveReadView> {
    return this.query.read(actor, FileContentInput.fromTool(raw));
  }
}

/** drive_put: file_id가 없으면 새 문서, 있으면 Moda가 만든 문서에 새 버전 (base_version) */
@Injectable()
export class DrivePutTool extends BaseTool {
  readonly name = 'drive_put';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      request_id: BaseTool.REQUEST_ID,
      file_id: { type: 'string', format: 'uuid' },
      base_version: { type: 'integer', minimum: 1 },
      folder_id: { type: 'string', format: 'uuid' },
      project_id: { type: 'string', format: 'uuid' },
      name: { type: 'string', minLength: 1, maxLength: DrivePolicy.NAME_MAX },
      body: { type: 'string', maxLength: DrivePolicy.DOC_MAX },
      note: { type: 'string', maxLength: 300 },
    },
    required: ['request_id', 'body'],
  };

  constructor(private readonly service: DriveFileService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<DriveFileView> {
    return this.service.put(actor, PutDocInput.fromTool(raw));
  }
}
