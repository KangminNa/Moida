import { Logger, Module, type OnApplicationBootstrap, type OnModuleInit } from '@nestjs/common';
import { BlobStore, PastSessions, SecretRotation, SystemActor } from '../platform';
import { TaskModule } from '../task';
import { SessionArchiveQuery } from './archive/session-archive.query';
import { SessionBudgetController } from './budget/session-budget.api';
import { SessionBudgetQuery } from './budget/session-budget.query';
import { SessionBudgetService } from './budget/session-budget.service';
import { SessionLeftQuery } from './left/session-left.query';
import { SessionLeftService } from './left/session-left.service';
import { SessionMarkController } from './mark/session-mark.api';
import { SessionMarkQuery } from './mark/session-mark.query';
import { SessionMarkService } from './mark/session-mark.service';
import { SessionNoteController } from './note/session-note.api';
import { SessionNoteQuery } from './note/session-note.query';
import { SessionNoteService } from './note/session-note.service';
import { SessionNoteLearnService } from './note/session-note-learn.service';
import { SessionNoteTurnsQuery } from './note/session-note-turns.query';
import { SessionCardsQuery } from './plan/session-cards.query';
import { SessionChooseQuery } from './plan/session-choose.query';
import { SessionLearnQuery } from './plan/session-learn.query';
import { SessionLinkQuery } from './plan/session-link.query';
import { SessionPlanController } from './plan/session-plan.api';
import { SessionPlanQuery } from './plan/session-plan.query';
import { SessionPlanService } from './plan/session-plan.service';
import { SessionTakenQuery } from './plan/session-taken.query';
import { SessionPrefController } from './pref/session-pref.api';
import { SessionPrefQuery } from './pref/session-pref.query';
import { SessionPrefService } from './pref/session-pref.service';
import { SessionQuery } from './push/session.query';
import { SessionPushService } from './push/session-push.service';
import { SessionReparseService } from './push/session-reparse.service';
import { SessionResealService } from './push/session-reseal.service';
import { SessionPastQuery } from './read/session-past.query';
import { SessionReadController } from './read/session-read.api';
import { SessionReadQuery } from './read/session-read.query';
import { SessionTurnQuery } from './read/session-turn.query';
import { SessionRuleController } from './rule/session-rule.api';
import { SessionRuleQuery } from './rule/session-rule.query';
import { SessionRuleService } from './rule/session-rule.service';
import { SessionRuleLearnService } from './rule/session-rule-learn.service';
import { SessionRuleWordsQuery } from './rule/session-rule-words.query';
import { SessionTools } from './session-tools';
import { SessionShareController } from './share/session-share.api';
import { SessionShareQuery } from './share/session-share.query';
import { SessionShareService } from './share/session-share.service';

// 세션 (S1b 2026-12-16, docs/세션.md): 기기가 올린 Claude Code · Codex 세션 파일의 원본과 정리본.
// 원본은 바이트 자리로 이어 붙이기만 하고(잠가서 파일 저장소에), 정리본은 서버가 원본에서 만든다 (파서 @moida/transcript)
@Module({
  imports: [TaskModule],
  controllers: [
    SessionPlanController,
    SessionMarkController,
    SessionPrefController,
    SessionBudgetController,
    SessionShareController,
    SessionRuleController,
    SessionNoteController,
    SessionReadController,
  ],
  providers: [
    SessionQuery,
    SessionPushService,
    SessionReparseService,
    SessionResealService,
    SessionArchiveQuery,
    SessionReadQuery,
    SessionTurnQuery,
    SessionPastQuery,
    SessionTakenQuery,
    SessionPlanQuery,
    SessionLinkQuery,
    SessionLearnQuery,
    SessionCardsQuery,
    SessionChooseQuery,
    SessionPrefQuery,
    SessionPrefService,
    SessionBudgetQuery,
    SessionBudgetService,
    SessionPlanService,
    SessionMarkQuery,
    SessionMarkService,
    SessionShareQuery,
    SessionShareService,
    SessionRuleQuery,
    SessionRuleWordsQuery,
    SessionRuleService,
    SessionRuleLearnService,
    SessionNoteQuery,
    SessionNoteTurnsQuery,
    SessionNoteService,
    SessionNoteLearnService,
    SessionLeftQuery,
    SessionLeftService,
    SessionTools,
    ...SessionTools.PROVIDERS,
  ],
  exports: [SessionTools],
})
export class SessionModule implements OnModuleInit, OnApplicationBootstrap {
  private readonly log = new Logger('SessionModule');

  constructor(
    private readonly blobs: BlobStore,
    private readonly query: SessionQuery,
    private readonly reparse: SessionReparseService,
    private readonly reseal: SessionResealService,
    private readonly rotation: SecretRotation,
    private readonly past: PastSessions,
    private readonly pastQuery: SessionPastQuery,
  ) {}

  onModuleInit(): void {
    this.blobs.registerUse(['session.raw_chunks.blob_hash'], (actor, hashes) =>
      this.query.usedBlobs(actor, hashes),
    );
    // 세션 이어받기 (O5c): 사람이 직접 쓴 세션의 회차를 task가 읽는다
    this.past.register({
      head: (actor, id) => this.pastQuery.head(actor, id),
      nameOf: (spaceId, id) => this.pastQuery.nameOf(spaceId, id),
      originOf: (spaceId, id) => this.pastQuery.originOf(spaceId, id),
      keptBy: (spaceId, chatId) => this.pastQuery.keptBy(spaceId, chatId),
      turns: (id, to, count, cut) => this.pastQuery.turns(id, to, count, cut),
    });
    // 서버 키를 바꾸면 원본 조각을 새 키로 다시 잠근다 (S1f, pnpm secret:rotate)
    this.rotation.register('session.raw_chunks', (actor) => this.reseal.resealRaw(actor));
  }

  /** 파서의 판이 올랐으면 옛 판의 정리본을 다시 만든다 (시작을 막지 않는다) */
  onApplicationBootstrap(): void {
    this.reparse
      .reparseStale(new SystemActor())
      .then((n) => n > 0 && this.log.log(`세션 ${n}개의 정리본을 다시 만들었어요`))
      .catch((error: Error) => this.log.error(`세션 다시 파싱이 멈췄어요: ${error.message}`));
  }
}
