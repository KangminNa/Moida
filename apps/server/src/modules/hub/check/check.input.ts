import { BaseRequest } from '../../platform';
import { CHECK_STATE } from '../hub.tables';
import { HubMessageInput } from '../link/hub-message.input';
import type { CheckReport } from './check';

/** 앱의 check.state { checkId, state, commit, exit, ms, tail, testFiles, error } */
export class CheckStateInput extends BaseRequest {
  private static readonly KEYS = [
    'checkId',
    'state',
    'commit',
    'exit',
    'ms',
    'tail',
    'testFiles',
    'error',
  ];

  private constructor(
    readonly checkId: string,
    readonly report: CheckReport,
  ) {
    super();
  }

  static from(raw: unknown): CheckStateInput {
    return BaseRequest.read(raw, (f) => {
      HubMessageInput.only(f, raw, CheckStateInput.KEYS);
      const given = f.text('state', 20);
      const state = CHECK_STATE.find((s) => s === given);
      if (!state) f.reject('state', `${CHECK_STATE.join(' · ')} 중 하나여야 해요`);
      const commit = f.optionalText('commit', 64);
      if (commit !== null && !/^[0-9a-f]{40,64}$/.test(commit))
        f.reject('commit', '커밋 id여야 해요');
      return new CheckStateInput(f.uuid('checkId'), {
        state: state ?? 'broken',
        commit,
        exit: f.optionalInteger('exit', -2_147_483_648, 2_147_483_647),
        ms: f.optionalInteger('ms', 0, 2_147_483_647),
        tail: f.optionalText('tail', 4000),
        testFiles: f.optionalInteger('testFiles', 0, 10_000_000),
        error: f.optionalText('error', 500),
      });
    });
  }
}
