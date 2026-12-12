import { Injectable } from '@nestjs/common';
import {
  type Actor,
  Conflict,
  Database,
  EntityService,
  type Sql,
  type VersionInput,
} from '../../platform';
import type { CreateFolderInput, EditPlaceInput } from './drive.input';
import { DrivePolicy } from './drive.policy';
import type { DriveFolderView } from './drive.view';
import { DriveFolder } from './drive-folder';
import { DriveFolderRepository } from './drive-folder.repository';
import { ProjectFolders } from './project-folder.policy';

// 폴더 쓰기 (파일 D1, 2026-12-11). 관리자만. 모두 공간 잠금 안에서 나무를 읽고 정한다:
// 새 자리는 살아 있어야 하고(아니면 404), 깊이 8단계 · 자기 안으로 옮기기 금지(422), 같은 폴더 안 같은 이름은 409 name_taken
@Injectable()
export class DriveFolderService extends EntityService<DriveFolder> {
  constructor(db: Database) {
    super(db);
  }

  protected store(tx: Sql): DriveFolderRepository {
    return new DriveFolderRepository(tx);
  }

  /** 만든다. 같은 requestId는 처음 만든 것 (이름 · 자리가 다르면 409). 프로젝트 폴더는 프로젝트마다 하나 */
  create(actor: Actor, req: CreateFolderInput): Promise<DriveFolderView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const repo = this.store(tx);
      await repo.lockSpace(spaceId);
      const sent = await repo.sent(spaceId, req.requestId);
      if (sent) {
        sent.assertResent(req.parentId, req.name);
        return sent.view();
      }
      const ancestors =
        req.parentId === null ? [] : DrivePolicy.aliveIds(await repo.chain(spaceId, req.parentId));
      DrivePolicy.assertDepth(ancestors.length + 1);
      const name = DrivePolicy.nameOf(req.name);
      await this.assertFree(repo, spaceId, req.parentId, name, null);
      if (req.projectId !== null && (await repo.ofProject(spaceId, req.projectId)))
        throw new Conflict('이 프로젝트의 폴더가 이미 있어요').because('project_folder');
      const folder = DriveFolder.open(
        spaceId,
        req.requestId,
        req.parentId,
        name,
        req.projectId,
        new Date(),
      );
      await repo.save(folder);
      return folder.view();
    });
  }

  /**
   * 프로젝트 폴더를 갖춘다 (F1, 서버가 이벤트로 부른다): 맨 위에 프로젝트 이름의 폴더 하나와 하위 폴더 다섯.
   * 살아 있는 프로젝트 폴더가 있거나, 예전에 만든 것을 관리자가 휴지통에 보냈으면 그대로 둔다. 두 번 불려도 같다
   */
  ensureProject(spaceId: string, projectId: string, projectName: string): Promise<void> {
    return this.transaction(async (tx) => {
      const repo = this.store(tx);
      await repo.lockSpace(spaceId);
      if (await repo.ofProject(spaceId, projectId)) return;
      if (await repo.sent(spaceId, ProjectFolders.requestOf(projectId))) return;
      const now = new Date();
      let name: string | null = null;
      for (const candidate of ProjectFolders.names(projectName))
        if (!(await repo.nameTaken(spaceId, null, candidate, null))) {
          name = candidate;
          break;
        }
      if (name === null) return;
      const top = DriveFolder.open(
        spaceId,
        ProjectFolders.requestOf(projectId),
        null,
        name,
        projectId,
        now,
      );
      await repo.save(top);
      for (const kind of ProjectFolders.KINDS)
        await repo.save(
          DriveFolder.open(
            spaceId,
            ProjectFolders.requestOf(projectId, kind.key),
            top.id,
            kind.name,
            null,
            now,
          ),
        );
    });
  }

  /** 이름 · 자리를 바꾼다 (본 version) */
  edit(actor: Actor, req: EditPlaceInput): Promise<DriveFolderView> {
    return this.write(actor, req, async (repo, spaceId, folder) => {
      const parentId = req.placeId === undefined ? folder.parentId : req.placeId;
      const ancestors =
        parentId === null ? [] : DrivePolicy.aliveIds(await repo.chain(spaceId, parentId));
      const height = req.placeId === undefined ? 1 : await repo.height(folder.id);
      const name = req.name === undefined ? folder.name : DrivePolicy.nameOf(req.name);
      folder.edit({ name, parentId }, ancestors, height, new Date());
      await this.assertFree(repo, spaceId, parentId, name, folder.id);
    });
  }

  /** 휴지통으로 (안의 것은 함께 숨는다, 되살릴 수 있다) */
  trash(actor: Actor, req: VersionInput): Promise<DriveFolderView> {
    return this.write(actor, req, async (_repo, _spaceId, folder) => folder.trash(new Date()));
  }

  /** 되살린다. 그 자리가 휴지통에 있으면 404, 같은 이름이 생겼으면 409 name_taken */
  untrash(actor: Actor, req: VersionInput): Promise<DriveFolderView> {
    return this.write(actor, req, async (repo, spaceId, folder) => {
      if (folder.parentId !== null)
        DrivePolicy.aliveIds(await repo.chain(spaceId, folder.parentId));
      folder.untrash(new Date());
      await this.assertFree(repo, spaceId, folder.parentId, folder.name, folder.id);
    });
  }

  private write(
    actor: Actor,
    target: { id: string; version: number },
    apply: (repo: DriveFolderRepository, spaceId: string, folder: DriveFolder) => Promise<void>,
  ): Promise<DriveFolderView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const repo = this.store(tx);
      await repo.lockSpace(spaceId);
      const folder = await repo.lock(spaceId, target.id);
      folder.assertVersion(target.version);
      await apply(repo, spaceId, folder);
      await repo.save(folder);
      return folder.view();
    });
  }

  private async assertFree(
    repo: DriveFolderRepository,
    spaceId: string,
    parentId: string | null,
    name: string,
    exceptId: string | null,
  ): Promise<void> {
    if (await repo.nameTaken(spaceId, parentId, name, exceptId))
      throw new Conflict(`같은 이름의 폴더가 있어요: ${name}`).because('name_taken');
  }
}
