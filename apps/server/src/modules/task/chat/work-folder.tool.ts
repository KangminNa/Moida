import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { WorkFolderInput } from './work-folder.input';
import { WorkFolderService } from './work-folder.service';
import type { WorkFolderView } from './work-folder.view';

/** work_in_folder: 화면에서 하던 회차를 허락받은 폴더로 옮겨 코드를 고친다 (docs/허브.md 5d-11장). 글은 task.tools.ko.json에 */
@Injectable()
export class WorkFolderTool extends BaseTool {
  readonly name = 'work_in_folder';
  override readonly team = true;
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      folder: { type: 'string', maxLength: 600 },
      found: { type: 'string', maxLength: WorkFolderInput.FOUND_MAX },
      direct: { type: 'boolean' },
    },
  };

  constructor(private readonly folders: WorkFolderService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<WorkFolderView> {
    return this.folders.enter(actor, WorkFolderInput.from(raw));
  }
}
