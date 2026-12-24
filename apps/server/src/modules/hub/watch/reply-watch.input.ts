import { BaseRequest } from '../../platform';
import { REPLY_WATCH_STATE } from '../hub.tables';
import { HubMessageInput } from '../link/hub-message.input';
import type { WatchReport } from './reply-watch';

/** 앱의 watch.state { watchId, taskId, app, partner, state, reason, n, replies, max, until }. 대화 글은 없다 */
export class WatchStateInput extends BaseRequest {
  private static readonly KEYS = [
    'watchId',
    'taskId',
    'app',
    'partner',
    'state',
    'reason',
    'n',
    'replies',
    'max',
    'until',
  ];

  private constructor(
    readonly watchId: string,
    readonly taskId: string,
    readonly app: string,
    readonly partner: string,
    readonly max: number,
    readonly until: Date,
    readonly report: WatchReport,
  ) {
    super();
  }

  static from(raw: unknown): WatchStateInput {
    return BaseRequest.read(raw, (f) => {
      HubMessageInput.only(f, raw, WatchStateInput.KEYS);
      const given = f.text('state', 20);
      const state = REPLY_WATCH_STATE.find((s) => s === given);
      if (!state) f.reject('state', `${REPLY_WATCH_STATE.join(' · ')} 중 하나여야 해요`);
      const until = f.optionalDate('until');
      if (until === null) f.reject('until', '언제까지인지 적어 주세요');
      return new WatchStateInput(
        f.uuid('watchId'),
        f.uuid('taskId'),
        f.text('app', 100),
        f.text('partner', 80),
        f.integer('max', 1, 10),
        until ?? new Date(),
        {
          state: state ?? 'stopped',
          reason: f.optionalText('reason', 40),
          turn: f.integer('n', 0, 1000),
          replies: f.integer('replies', 0, 10),
        },
      );
    });
  }
}

/** GET api/reply-watches?chat=<대화 id> · POST api/reply-watches/:id/stop */
export class ReplyWatchIdInput extends BaseRequest {
  private constructor(readonly id: string) {
    super();
  }

  static from(id: unknown): ReplyWatchIdInput {
    return BaseRequest.read({ id }, (f) => new ReplyWatchIdInput(f.uuid('id')));
  }
}
