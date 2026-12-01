import type { Work } from '../../../apps/server/src/plugin-api';
import { MailItemView } from './views';

// 주소 바꾸기 (2026-12-01, 메일 알림 › 사람 탭, 마이그레이션 email_address_move): 관리자가 구독자의 주소를 바꾸면
//   새 주소(move_to)로 확인 메일을 보낸다. 새 주소에서 확인 링크(구독 확인과 같은 화면 /store?mail=confirm)를 누르면
//   그 요청의 줄들이 새 주소로 바뀐다. 누르기 전까지는 지금 주소로 계속 받는다 (받지 못하는 틈이 없고, 남의 주소를 마음대로 넣지 못한다)

/** 바꾸기 요청이 확인을 기다리는 날 수 (지나면 요청만 지운다) */
const MOVE_DAYS = 7;

/** 주소 바꾸기 확인 메일 (요청 하나에 한 통, 보낸 때를 먼저 적는다). 몫(room) 안에서 */
export async function moveMails(work: Work, room: number): Promise<MailItemView[]> {
  await work.sql`
    UPDATE email.subscribers SET move_to = NULL, move_token = NULL, move_sent_at = NULL
    WHERE move_token IS NOT NULL AND move_sent_at < now() - make_interval(days => ${MOVE_DAYS})`;
  if (room <= 0) return [];
  const rows = await work.sql<{ move_token: string; move_to: string; app_name: string | null }[]>`
    UPDATE email.subscribers SET move_sent_at = now()
    WHERE move_token IN (SELECT move_token FROM email.subscribers
                         WHERE move_token IS NOT NULL AND move_sent_at IS NULL
                         ORDER BY created_at LIMIT ${room})
      AND move_sent_at IS NULL
    RETURNING move_token, move_to, app_name`;
  const byToken = new Map<string, { address: string; apps: string[] }>();
  for (const r of rows) {
    const group = byToken.get(r.move_token) ?? { address: r.move_to, apps: [] };
    if (r.app_name && !group.apps.includes(r.app_name)) group.apps.push(r.app_name);
    byToken.set(r.move_token, group);
  }
  return [...byToken].map(
    ([token, g]) => new MailItemView('confirm', g.address, token, g.apps, null, null, '', ''),
  );
}

/**
 * 확인 링크의 열쇠가 주소 바꾸기 요청이면 그 줄들을 새 주소로 바꾼다. 그사이 새 주소가 같은 앱 · 목록에 이미 들어왔으면
 * 옛 줄은 지운다 (새 주소가 이미 받는다). 바꾼 앱 · 목록 이름들, 요청이 아니면 null
 */
export async function confirmMove(work: Work, token: string): Promise<string[] | null> {
  const rows = await work.sql<
    {
      id: string;
      app_id: string | null;
      list_id: string | null;
      move_to: string;
      app_name: string | null;
    }[]
  >`
    SELECT id, app_id, list_id, move_to, app_name FROM email.subscribers
    WHERE move_token = ${token} FOR UPDATE`;
  if (rows.length === 0) return null;
  for (const r of rows) {
    const [taken] = await work.sql<{ id: string }[]>`
      SELECT id FROM email.subscribers
      WHERE address = ${r.move_to} AND member_id IS NULL AND account_id IS NULL
        AND (app_id = ${r.app_id}::uuid OR list_id = ${r.list_id}::uuid)`;
    if (taken) {
      await work.sql`DELETE FROM email.deliveries WHERE subscriber_id = ${r.id} AND status = 'queued'`;
      await work.sql`DELETE FROM email.subscribers WHERE id = ${r.id}`;
      continue;
    }
    await work.sql`
      UPDATE email.subscribers
      SET address = move_to, move_to = NULL, move_token = NULL, move_sent_at = NULL
      WHERE id = ${r.id}`;
  }
  return rows.flatMap((r) => (r.app_name ? [r.app_name] : []));
}
