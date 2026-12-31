import { Injectable, type OnModuleInit } from '@nestjs/common';
import { NoticeCatalog, NoticeKind } from '../platform';
import { ApprovalBrief } from './approval/approval-brief.policy';
import { ModaApprove } from './approval/moda-approve.policy';

// task가 알리는 것 (7단계). 무엇을 알릴지는 알리는 모듈이 정하고 platform의 NoticeCatalog에 등록한다.
//   결재 요청(즉시): 결재가 끝나면(승인 · 거절 · 고쳐 달라 · 취소) 그 알림을 읽음으로
//   작업 실패(즉시)
//   대화 (2차 1-5, 즉시): 회차의 답 (웹 푸시까지, 메일은 기본 끔 2026-11-27). 맡을 에이전트를 묻는 질문은 O-2에서 없앴다 (상대는 늘 대표)
//   스케줄 건너뜀(기록만): ScheduleService가 하루 한도 · 꺼진 컴퓨터로 건너뛸 때 바로 남긴다
@Injectable()
export class TaskNotices implements OnModuleInit {
  static readonly APPROVAL = 'task.approval.requested';
  static readonly FAILED = 'task.task.failed';
  static readonly SCHEDULE_SKIPPED = 'task.schedule.skipped';
  static readonly SCHEDULE_LATE = 'task.schedule.late';
  /** 잇달아 실패해 끈 레시피 (2026-11-20 자동화 건강 검사, 바로 알림) */
  static readonly SCHEDULE_STOPPED = 'task.schedule.stopped';
  /** 보내기 직전에 멈춰 둔 차례 (2026-12-31 자동화 1단계, ScheduleRuns, 바로 알림) */
  static readonly SCHEDULE_HELD = 'task.schedule.held';
  static readonly CHAT_ANSWERED = 'task.chat.answered';
  /** 커넥터의 도구가 바뀌어 멈춤 (C3, 2026-11-25): ExternalToolCheckService가 같은 트랜잭션에서 Notices.post로 */
  static readonly CONNECTOR_CHANGED = 'task.connector.changed';
  /** Moda가 품질 · 비용 칸을 바꿈 (Moda 2 S4a, D1: 승인 없이 바꾸고 알린다, 기록만) */
  static readonly LEAD_TUNED = 'task.lead.tuned';
  /** 스킬 바뀜 (Moda 2 S4c, D16: 시험 · 시범을 통과하면 Moda가 반영하고 알린다, 기록만) */
  static readonly SKILL_CHANGED = 'task.skill.changed';
  /** Moda가 대화에서 프로젝트에 저장소를 이음 (2026-12-07, ProjectRepoLink가 같은 트랜잭션에서 Notices.post로, 기록만) */
  static readonly REPO_LINKED = 'task.project.repo_linked';
  /** 자동 모드의 Moda가 붙이기를 승인함 (2026-12-14, ModaApprove.AUTO_NOTE, 즉시). 끄기는 승인 › Moda가 승인한 것에서 */
  static readonly AUTO_APPROVED = 'task.approval.moda_auto';
  /** PR의 CI 실패 · 리뷰 의견을 이어 고친 결과 (O6a · O6b, ChatPullFix가 같은 트랜잭션에서 Notices.post로, 즉시) */
  static readonly CI_FOLLOW = 'task.chat.ci_follow';
  private static readonly APPROVAL_ENDED = [
    'task.approval.granted',
    'task.approval.rejected',
    'task.approval.revision_requested',
    'task.approval.cancelled',
  ];
  private static readonly BODY_MAX = 300;
  /** 결과 카드의 동작 (Approval.CARD. 알림 등록은 결재 엔티티를 가져오지 않는다) */
  private static readonly CARD = 'task.chat.result';
  /** 확인 필요 판단 (L3, DecisionAsk.ACTION): 대화의 판단 칸에서 고른다 */
  private static readonly DECISION = 'task.decision';
  private static readonly TITLES: Readonly<Record<string, string>> = {
    [TaskNotices.CARD]: '결과를 골라 주세요',
    [TaskNotices.DECISION]: '판단을 골라 주세요',
  };

  /** 알림을 누르면 갈 곳: 결과 카드 · 판단은 그 대화, 나머지는 승인 목록 */
  private static linkOf(data: Readonly<Record<string, unknown>>): string {
    if (data.action === TaskNotices.CARD) return `/admin/chats/${data.targetId}`;
    const chatId = (data.payload as { chatId?: unknown } | null)?.chatId;
    if (data.action === TaskNotices.DECISION && typeof chatId === 'string')
      return `/admin/chats/${chatId}`;
    return '/admin/approvals';
  }

  constructor(private readonly catalog: NoticeCatalog) {}

  onModuleInit(): void {
    this.catalog.define(
      new NoticeKind(TaskNotices.APPROVAL, '승인 요청', NoticeKind.IMMEDIATE)
        // 대화의 일에서 올라온 결재(chatId)는 따로 알리지 않는다: 결과 카드(task.chat.result)가 생길 때 한 번 (2차 2단계)
        // Moda가 정하는 승인(ModaApprove, 2026-12-07)도 사람에게 알리지 않는다
        .from(['task.approval.requested'], (e) =>
          e.data.chatId || ModaApprove.silent(String(e.data.action), e.data.payload)
            ? null
            : {
                title: TaskNotices.TITLES[String(e.data.action)] ?? '승인을 기다려요',
                body: [e.data.note, e.data.action]
                  .filter((v) => typeof v === 'string' && v !== '')
                  .join(' · ')
                  .slice(0, TaskNotices.BODY_MAX),
                link: TaskNotices.linkOf(e.data),
                group_key: `approval:${e.data.approvalId}`,
                data: { approvalId: e.data.approvalId, taskId: e.data.taskId },
              },
        )
        .settledOn(TaskNotices.APPROVAL_ENDED, (e) => `approval:${e.data.approvalId}`),
    );
    this.catalog.define(
      new NoticeKind(TaskNotices.AUTO_APPROVED, 'Moda의 자동 승인', NoticeKind.IMMEDIATE).from(
        ['task.approval.granted'],
        (e) =>
          e.data.note !== ModaApprove.AUTO_NOTE
            ? null
            : {
                title: ModaApprove.AUTO_NOTE,
                body: ApprovalBrief.of({
                  action: String(e.data.action),
                  target_kind: String(e.data.targetKind ?? ''),
                  note: null,
                  status: 'approved',
                }).what.slice(0, TaskNotices.BODY_MAX),
                link: '/admin/approvals?status=moda',
                group_key: `approval-auto:${e.data.approvalId}`,
                data: { approvalId: e.data.approvalId },
              },
      ),
    );
    this.catalog.define(
      new NoticeKind(TaskNotices.FAILED, '작업 실패', NoticeKind.IMMEDIATE).from(
        ['task.task.changed'],
        (e) =>
          // 팀원의 일(member, O5a)은 관리자에게 알리지 않는다
          e.data.status !== 'failed' || e.data.member
            ? null
            : {
                title: `작업이 실패했어요: ${String(e.data.title ?? '')}`.slice(0, 200),
                body: String(e.data.error ?? '').slice(0, TaskNotices.BODY_MAX),
                link: `/admin/tasks/${e.data.taskId}`,
                group_key: `task-failed:${e.data.taskId}`,
                data: { taskId: e.data.taskId },
              },
      ),
    );
    this.catalog.define(
      new NoticeKind(TaskNotices.CHAT_ANSWERED, '대화의 답', NoticeKind.IMMEDIATE).from(
        [TaskNotices.CHAT_ANSWERED],
        (e) => ({
          title: `답이 왔어요 · ${String(e.data.title ?? '')}`.slice(0, 200),
          // 잠금 화면에 뜨므로 답의 글은 싣지 않는다
          link: `/admin/chats/${e.data.chatId}`,
          group_key: `chat-answer:${e.data.chatId}`,
          data: { chatId: e.data.chatId },
        }),
      ),
    );
    this.catalog.define(
      new NoticeKind(TaskNotices.SCHEDULE_SKIPPED, '스케줄 건너뜀', NoticeKind.LOG),
    );
    this.catalog.define(
      new NoticeKind(TaskNotices.SCHEDULE_LATE, '스케줄 늦어짐', NoticeKind.IMMEDIATE),
    );
    this.catalog.define(
      new NoticeKind(TaskNotices.SCHEDULE_STOPPED, '자동화 멈춤', NoticeKind.IMMEDIATE),
    );
    this.catalog.define(
      new NoticeKind(TaskNotices.SCHEDULE_HELD, '보내기 직전에 멈춤', NoticeKind.IMMEDIATE),
    );
    this.catalog.define(
      new NoticeKind(TaskNotices.CONNECTOR_CHANGED, 'MCP 도구 바뀜', NoticeKind.IMMEDIATE),
    );
    this.catalog.define(new NoticeKind(TaskNotices.LEAD_TUNED, 'Moda의 설정 바꿈', NoticeKind.LOG));
    this.catalog.define(new NoticeKind(TaskNotices.SKILL_CHANGED, '스킬 바뀜', NoticeKind.LOG));
    this.catalog.define(
      new NoticeKind(TaskNotices.CI_FOLLOW, 'PR 이어 고치기', NoticeKind.IMMEDIATE),
    );
    this.catalog.define(
      new NoticeKind(TaskNotices.REPO_LINKED, '프로젝트 저장소 이음', NoticeKind.LOG),
    );
  }
}
