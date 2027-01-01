import type { AppCommands } from '../app-commands';
import type { AppMessage } from '../app-message';
import type { HubTeach } from './hub-teach';
import { TeachWrong } from './teach-fix';

/** 앱의 자동화 화면과 O.D에서 누른 것 */
export type TeachPress =
  | { readonly do: 'start'; readonly name: string }
  | { readonly do: 'done' | 'quit' }
  | { readonly do: 'drop'; readonly id: string }
  /** 늘 같게 ↔ 할 때마다 정함 */
  | { readonly do: 'flip'; readonly id: string; readonly n: number; readonly to: 'same' | 'each' };

/** teach{do, name?, id?, n?, to?}. 모양이 틀리면 버린다 */
export function pressTeach(got: AppMessage, commands: Pick<AppCommands, 'teach'>): void {
  const [what, id, to] = [got.str('do'), got.str('id'), got.str('to')];
  const { n } = got.msg;
  if (what === 'start') commands.teach({ do: what, name: (got.str('name') ?? '').slice(0, 60) });
  if (what === 'done' || what === 'quit') commands.teach({ do: what });
  if (what === 'drop' && id) commands.teach({ do: what, id });
  if (what === 'flip' && id && typeof n === 'number' && (to === 'same' || to === 'each'))
    commands.teach({ do: what, id, n, to });
}

export function teachPress(teach: HubTeach, press: TeachPress): void {
  if (press.do === 'start') teach.start(press.name);
  if (press.do === 'done') teach.done();
  if (press.do === 'quit') teach.stop();
  if (press.do === 'drop') teach.drop(press.id);
  if (press.do !== 'flip') return;
  try {
    teach.fix(press.id, [{ n: press.n, to: press.to }]);
  } catch (error) {
    // 그사이 지워졌거나 바뀌었다: 지금 모습을 다시 보인다
    if (!(error instanceof TeachWrong)) throw error;
    teach.show();
  }
}
