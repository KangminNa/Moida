import { Injectable } from '@nestjs/common';
import {
  Actor,
  BaseService,
  BlobStore,
  Database,
  Forbidden,
  Idempotency,
  RuleViolation,
  SecretBox,
  SensitivePolicy,
  ValueList,
} from '../../platform';
import { TaskQuery } from '../../task';
import { SESSION_TOOL } from '../session.tables';
import { Session } from './session';
import { SessionRepository } from './session.repository';
import { SessionPushView } from './session.view';
import { SessionParsePolicy } from './session-parse.policy';
import type { SessionPushInput } from './session-push.input';
import { SessionRaw } from './session-raw';
import { SessionTurnPolicy } from './session-turn.policy';

// 세션 받기 (S1b, docs/세션.md 4장): 기기가 세션 파일의 원본을 바이트 자리로 이어 올린다.
// 트랜잭션 밖에서 원본 조각을 줄이고 잠가 파일 저장소에 두고, 트랜잭션 안에서 세션 줄을 잠근 채
// 자리를 보고(이어짐 · 겹침 · 409 session_gap) 조각을 붙이고 파서로 읽어 정리본 줄을 더한다
@Injectable()
export class SessionPushService extends BaseService {
  static readonly PUSH = 'session_push';

  constructor(
    db: Database,
    private readonly blobs: BlobStore,
    private readonly box: SecretBox,
    private readonly sensitive: SensitivePolicy,
    private readonly tasks: TaskQuery,
  ) {
    super(db);
  }

  async push(actor: Actor, input: SessionPushInput): Promise<SessionPushView> {
    if (actor.kind !== 'device') throw new Forbidden(Actor.SESSIONS, '기기만 세션을 올려요');
    // 기기는 sessions 권한으로 자기 세션을, 서버 러너는 run 권한으로 자기가 돌린 일의 Moda 세션을 (S1c)
    const ran = input.taskId === null ? null : await this.tasks.ranBy(actor, input.taskId);
    if (ran === null) actor.assertCan(Actor.SESSIONS);
    const spaceId = actor.requireSpace();
    const deviceId = actor.id as string;
    if (!ValueList.has(SESSION_TOOL, input.tool))
      throw new RuleViolation(`모르는 도구예요: ${input.tool}`);
    const tool = input.tool;
    const blob =
      input.data.length === 0
        ? null
        : await this.blobs.save(SessionRaw.pack(this.box, input.data), SessionRaw.MIME);
    return this.transaction(async (tx) => {
      const once = Idempotency.forActor(tx, actor, input.requestId, SessionPushService.PUSH);
      const before = await once.previous();
      if (before) return SessionPushView.restore(before);
      const repo = new SessionRepository(tx);
      const now = new Date();
      const fromHub = ran === null && actor.can(Actor.HUB);
      const fresh = Session.open(
        spaceId,
        deviceId,
        tool,
        input.fileKey,
        now,
        ran?.id ?? null,
        fromHub,
        actor.ownerId,
      );
      const session = await repo.lockFile(fresh, deviceId, tool, input.fileKey);
      session.madeBy(ran?.id ?? null, ran?.chat_id ?? null);
      session.name(input.title && this.sensitive.hide(input.title));
      session.placed(input.repo);
      if (blob === null) {
        // 제목만 바꾼다 (S1e): 원본 자리는 그대로
        await repo.save(session);
        const view = new SessionPushView(session.id, session.rawBytes, 0, true);
        await once.remember(view.toJSON());
        return view;
      }
      const sameTo = await repo.chunkEnd(session.id, input.fromByte);
      let view: SessionPushView;
      if (!session.accepts(input.fromByte, input.toByte, sameTo)) {
        await repo.save(session);
        view = new SessionPushView(session.id, session.rawBytes, 0, true);
      } else {
        await repo.addChunk(session.id, input.fromByte, input.toByte, blob.hash);
        const state = SessionParsePolicy.stateOf(session.parseState);
        const parsed = SessionParsePolicy.read(tool, state, input.data);
        const refs = parsed.lines.map((line) => line.source_ref);
        const fresh = SessionParsePolicy.fresh(parsed.lines, await repo.seenRefs(session.id, refs));
        const clean = fresh.map((line) => ({
          ...line,
          text: this.sensitive.hide(line.text),
        }));
        await repo.addLines(session.id, session.lineCount, clean);
        // 파서 상태가 세션 정보를 들고 이어 와 meta.cwd는 앞 조각의 것도 담는다
        const turns = SessionTurnPolicy.next(
          await repo.openTurn(session.id),
          clean,
          parsed.meta.cwd,
          session.lineCount + 1,
        );
        await repo.saveTurns(session.id, turns);
        await repo.addUnknown(session.id, parsed.unknown);
        const { title } = parsed.meta;
        const meta = { ...parsed.meta, title: title && this.sensitive.hide(title) };
        session.advance(input.toByte, clean.length, parsed.state, meta, now);
        if (parsed.meta.parent)
          session.linkParent(await repo.idBySource(session, deviceId, parsed.meta.parent.sourceId));
        await repo.save(session);
        await repo.adoptChildren(session, deviceId);
        view = new SessionPushView(session.id, input.toByte, clean.length, false);
      }
      await once.remember(view.toJSON());
      return view;
    });
  }
}
