import { type Actor, Command, Operation, type Work } from '../../../apps/server/src/plugin-api';
import { MailTemplate } from './mail-template';
import { lockUsage, type MailLimits, note, spent } from './usage';
import { DoneView, NotifyBatchView, NotifyItemView } from './views';

// 회원 알림 메일을 잡고(claimNotify) 결과를 적는(reportNotify) 자기 동작 (서버 자신, 반복 작업 deliver만 부른다).
// 회원마다 가장 이른 알림이 10분을 넘기면 그때까지 쌓인 알림을 한 통으로 묶는다. 하루 · 한 달 상한의 몫(MailLimits) 안에서만 잡고,
// 잡은 수는 같은 트랜잭션에서 사용량(notify)에 센다. 주소는 이때 코어에 묻는다(lookup member-address): 그 사이 받기를 껐거나
// 나간 회원 · 관리자가 끈 앱의 알림은 보내지 않는다

type Picked = { id: string; member_id: string; app_id: string; subject: string; body: string };

/** 이번에 보낼 회원 알림 메일들 (서버 자신) */
export class ClaimNotify extends Command<Record<string, never>> {
  readonly name = 'claimNotify';
  readonly allow = Operation.SYSTEM;
  static readonly BATCH = 20;
  /** 이만큼 모아 한 통으로 */
  static readonly WINDOW = '10 minutes';

  constructor(private readonly limits: MailLimits) {
    super();
  }

  input(): Record<string, never> {
    return {};
  }

  async run(work: Work, _actor: Actor): Promise<NotifyBatchView> {
    await work.sql`
      UPDATE email.notify_notes SET status = 'failed', error = '보냈는지 알 수 없어요 (시간 초과)'
      WHERE status = 'sending' AND claimed_at < now() - interval '10 minutes'`;
    await lockUsage(work);
    const used = await spent(work);
    const room = Math.min(ClaimNotify.BATCH, this.limits.room('notify', used.today, used.month));
    if (room <= 0) return new NotifyBatchView([]);
    const picked = await work.sql<Picked[]>`
      WITH due AS (
        SELECT n.member_id FROM email.notify_notes n
        JOIN email.notify_apps a ON a.app_id = n.app_id
        WHERE n.status = 'queued'
        GROUP BY n.member_id HAVING min(n.created_at) <= now() - ${ClaimNotify.WINDOW}::interval
        ORDER BY min(n.created_at) LIMIT ${room})
      UPDATE email.notify_notes n SET status = 'sending', claimed_at = now()
      FROM due WHERE n.member_id = due.member_id AND n.status = 'queued'
      RETURNING n.id, n.member_id, n.app_id, n.subject, n.body`;
    if (picked.length === 0) return new NotifyBatchView([]);
    const members = [...new Set(picked.map((p) => p.member_id))];
    const addresses = await work.lookup('member-address', members);
    const names = await work.lookup('app', [...new Set(picked.map((p) => p.app_id))]);
    const rows = await work.sql<{ member_id: string; token: string }[]>`
      SELECT member_id, token FROM email.notify_members WHERE member_id = ANY(${members}::uuid[])`;
    const tokens = new Map(rows.map((r) => [r.member_id, r.token]));
    const items: NotifyItemView[] = [];
    const lost: string[] = [];
    for (const member of members) {
      const notes = picked.filter((p) => p.member_id === member);
      const address = addresses.get(member);
      const token = tokens.get(member);
      if (!address || !token) {
        lost.push(member);
        continue;
      }
      const app = names.get(notes[0]?.app_id ?? '') ?? MailTemplate.NAME;
      items.push(new NotifyItemView(member, address, token, app, notes));
    }
    if (lost.length > 0)
      await work.sql`
        UPDATE email.notify_notes SET status = 'failed', error = '받기를 껐거나 앱에서 나갔어요'
        WHERE member_id = ANY(${lost}::uuid[]) AND status = 'sending'`;
    await note(work, 'notify', items.length, 0);
    return new NotifyBatchView(items);
  }
}

type Result = { memberId: string; ok: boolean; error: string | null };

/** 회원 알림 메일을 보낸 결과 (서버 자신): 그 회원의 잡힌 알림을 sent · failed로 */
export class ReportNotify extends Command<{ results: readonly Result[] }> {
  readonly name = 'reportNotify';
  readonly allow = Operation.SYSTEM;

  input(raw: unknown): { results: readonly Result[] } {
    return this.fields(raw, (f) => ({
      results: f.nestedList('results', ClaimNotify.BATCH).map((r) => ({
        memberId: r.uuid('memberId'),
        ok: r.boolean('ok'),
        error: r.optionalText('error', 300),
      })),
    }));
  }

  async run(work: Work, _actor: Actor, input: { results: readonly Result[] }): Promise<DoneView> {
    for (const r of input.results)
      await work.sql`
        UPDATE email.notify_notes
        SET status = ${r.ok ? 'sent' : 'failed'}, error = ${r.ok ? null : r.error}, sent_at = now()
        WHERE member_id = ${r.memberId} AND status = 'sending'`;
    return new DoneView(true);
  }
}
