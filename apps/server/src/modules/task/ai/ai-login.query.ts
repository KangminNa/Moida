import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery, Database, Forbidden, RuleViolation, SecretBox } from '../../platform';
import { Task } from '../task/task';
import { TaskSignin } from '../task/task-signin';
import { aiLogins, tasks } from '../task.schema';
import { AI_LOGIN_TOOL, type TaskRow } from '../task.tables';
import type { AiLoginInput } from './ai-login.input';
import { AiLoginRepository } from './ai-login.repository';
import {
  AiSigninView,
  type AiTokenView,
  AiToolListView,
  AiToolView,
  EngineListView,
} from './ai-login.view';
import { Engines } from './engines';

// AI 로그인 읽기. 콘솔은 상태만 보고, 토큰은 run 권한을 가진 기기에게만 나간다.
@Injectable()
export class AiLoginQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly box: SecretBox,
  ) {
    super(db);
  }

  /** 엔진 목록 (task/engines.json, 리팩토링 E1). 관리자만 */
  engines(actor: Actor): EngineListView {
    actor.assertOwner();
    return new EngineListView(Engines.list().map((e) => e.view()));
  }

  /** 로그인을 받는 도구마다 한 줄. 아직 넣지 않았어도 보낸다. 진행 중인 웹 로그인을 함께 싣는다. 암호문은 읽지도 않는다 */
  async list(actor: Actor): Promise<AiToolListView> {
    actor.assertOwner();
    const space = actor.requireSpace();
    const now = new Date();
    const logins = await this.rows(
      aiLogins,
      { space_id: space },
      { columns: ['tool', 'expires_at', 'checked_at', 'last_error'] },
    );
    const signins = await this.rows(
      tasks,
      { space_id: space, kind: Task.AI_SIGNIN, status: [Task.QUEUED, Task.RUNNING] },
      { columns: ['id', 'status', 'payload'], order: ['id desc'] },
    );
    return new AiToolListView(
      AI_LOGIN_TOOL.map((tool) => {
        const row = logins.find((r) => r.tool === tool) ?? null;
        const signin = signins.find((r) => AiLoginQuery.toolOf(r) === tool);
        const expiresAt = row?.expires_at ?? null;
        return new AiToolView(
          tool,
          row,
          row !== null && (expiresAt === null || expiresAt.getTime() > now.getTime()),
          signin ? new AiSigninView(signin, AiLoginQuery.stepOf(signin)) : null,
        );
      }),
    );
  }

  /**
   * 러너에게 건넬 토큰. 작업 토큰에는 run이 들어갈 수 없지만, 이 값은 권한 이름 하나에만 맡기지 않고 기기인지도 본다:
   * AI가 지시문에 속아도 자기 로그인을 꺼내 가지 못하게.
   */
  async token(actor: Actor, req: AiLoginInput): Promise<AiTokenView> {
    actor.assertCan(Actor.RUN);
    if (actor.kind !== 'device' || !actor.spaceId) throw new Forbidden(Actor.RUN);
    // 서버의 로그인은 관리자의 것 (원칙 9): 팀원의 컴퓨터는 앱에 넣은 자기 로그인만 쓴다 (O5a)
    if (actor.ownerId !== null) throw new Forbidden(Actor.RUN).because('own_login_only');
    const login = await new AiLoginRepository(this.sql).byTool(actor.spaceId, req.tool);
    if (!login)
      throw new RuleViolation('AI 토큰을 아직 넣지 않았어요. 콘솔의 AI 메뉴에서 넣어 주세요');
    return login.tokenView(new Date(), this.box);
  }

  /** 웹 로그인의 도구 (payload.tool) */
  private static toolOf(row: Pick<TaskRow, 'payload'>): unknown {
    return (row.payload as Readonly<Record<string, unknown>> | null)?.tool;
  }

  /** 진행 중인 웹 로그인의 단계. 러너가 아직 받지 않았으면 시작 중이다 */
  private static stepOf(row: Pick<TaskRow, 'status' | 'payload'>): string {
    const step = (row.payload as Readonly<Record<string, unknown>> | null)?.step;
    if (row.status === Task.QUEUED || typeof step !== 'string') return TaskSignin.STARTING;
    return step;
  }
}
