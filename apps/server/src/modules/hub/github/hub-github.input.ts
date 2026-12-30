import { BaseRequest, type RequestFields } from '../../platform';
import { HubMessageInput } from '../link/hub-message.input';
import type { HubGithubState } from './hub-github.view';

type Get = NonNullable<HubGithubState['get']>;

/** 앱의 github.state. repos가 null이면 앞에 보낸 목록 그대로 */
export class HubGithubStateInput extends BaseRequest {
  static readonly REPOS_MAX = 300;
  private static readonly ACCOUNTS = ['checking', 'out', 'installing', 'waiting', 'in'] as const;
  private static readonly STEPS = [
    'ask',
    'check',
    'receive',
    'allow',
    'register',
    'done',
    'failed',
  ] as const;

  private constructor(
    readonly state: Omit<HubGithubState, 'repos'>,
    readonly repos: HubGithubState['repos'] | null,
  ) {
    super();
  }

  static from(raw: unknown): HubGithubStateInput {
    return BaseRequest.read(raw, (f) => {
      const keys = ['account', 'repos', 'loading', 'more', 'error', 'home', 'get'];
      HubMessageInput.only(f, raw, keys);
      const body = raw as Record<string, unknown>;
      const account = f.nested('account');
      const repos = body.repos === null ? null : HubGithubStateInput.reposOf(f);
      return new HubGithubStateInput(
        {
          account: {
            state: HubGithubStateInput.oneOf(account, 'state', HubGithubStateInput.ACCOUNTS),
            code: account.optionalText('code', 40),
            error: account.optionalText('error', 500),
          },
          loading: f.boolean('loading'),
          more: f.boolean('more'),
          error: f.optionalText('error', 500),
          home: f.text('home', 1000),
          get: body.get === null ? null : HubGithubStateInput.getOf(f),
        },
        repos,
      );
    });
  }

  private static reposOf(f: RequestFields): HubGithubState['repos'] {
    return f.nestedList('repos', HubGithubStateInput.REPOS_MAX).map((r) => ({
      name: r.text('name', 140),
      closed: r.boolean('closed'),
      about: r.optionalText('about', 100) ?? '',
      at: r.optionalText('at', 40),
      here: r.optionalText('here', 1000),
    }));
  }

  private static getOf(f: RequestFields): Get {
    const g = f.nested('get');
    return {
      name: g.optionalText('name', 200) ?? '',
      to: g.optionalText('to', 1200) ?? '',
      own: g.boolean('own'),
      step: HubGithubStateInput.oneOf(g, 'step', HubGithubStateInput.STEPS),
      percent: g.integer('percent', 0, 100),
      error: g.optionalText('error', 500),
      free: g.optionalText('free', 200),
      folder: g.optionalText('folder', 1000),
      projectId: g.optionalUuid('projectId'),
      note: g.optionalText('note', 500),
    };
  }

  private static oneOf<T extends string>(f: RequestFields, name: string, all: readonly T[]): T {
    const value = f.text(name, 20);
    const known = all.find((v) => v === value);
    if (!known) f.reject(name, `${all.join(' · ')} 중 하나여야 해요`);
    return known as T;
  }
}

/** 웹의 프로젝트 추가 창에서 누른 것 { do, repo?, url?, folder?, as? } → 앱에 github.press */
export class HubGithubPressInput extends BaseRequest {
  /** 폴더 고르기 창 · 허용은 그 컴퓨터에서만 누른다 */
  private static readonly DO = [
    'look',
    'login',
    'cancelLogin',
    'cancel',
    'clear',
    'get',
    'url',
    'open',
  ];

  private constructor(
    readonly hubId: string,
    readonly press: Readonly<Record<string, string>>,
  ) {
    super();
  }

  static from(id: string, raw: unknown): HubGithubPressInput {
    return BaseRequest.read({ ...(raw as object), id }, (f) => {
      const what = f.text('do', 20);
      if (!HubGithubPressInput.DO.includes(what))
        f.reject('do', `${HubGithubPressInput.DO.join(' · ')} 중 하나여야 해요`);
      const as = what === 'get' || what === 'url' ? f.optionalText('as', 140) : null;
      return new HubGithubPressInput(f.uuid('id'), {
        do: what,
        ...(what === 'get' ? { repo: f.text('repo', 140) } : {}),
        ...(what === 'url' ? { url: f.text('url', 500) } : {}),
        ...(what === 'open' ? { folder: f.text('folder', 1000) } : {}),
        ...(as ? { as } : {}),
      });
    });
  }
}

/** 허브 id 하나 (경로) */
export class HubGithubIdInput extends BaseRequest {
  private constructor(readonly hubId: string) {
    super();
  }

  static from(id: string): HubGithubIdInput {
    return BaseRequest.read({ id }, (f) => new HubGithubIdInput(f.uuid('id')));
  }
}
