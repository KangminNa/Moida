import type { AppCommands } from '../app-commands';
import type { AppMessage } from '../app-message';
import type { HubTeach } from './hub-teach';
import type { TeachAfter } from './teach-after';
import { TeachWrong } from './teach-fix';

/** 앱의 자동화 화면과 O.D에서 누른 것 */
export type TeachPress =
  | { readonly do: 'start'; readonly name: string }
  /** ok: 배운 것을 봤다 */
  | { readonly do: 'done' | 'quit' | 'ok' }
  /** undo: 고치기 바로 전으로 */
  | { readonly do: 'drop' | 'undo'; readonly id: string }
  /** 늘 같게 ↔ 할 때마다 정함 */
  | { readonly do: 'flip'; readonly id: string; readonly n: number; readonly to: 'same' | 'each' };

/** teach{do, name?, id?, n?, to?}. 모양이 틀리면 버린다 */
export function pressTeach(got: AppMessage, commands: Pick<AppCommands, 'teach'>): void {
  const [what, id, to] = [got.str('do'), got.str('id'), got.str('to')];
  const { n } = got.msg;
  if (what === 'start') commands.teach({ do: what, name: (got.str('name') ?? '').slice(0, 60) });
  if (what === 'done' || what === 'quit' || what === 'ok') commands.teach({ do: what });
  if ((what === 'drop' || what === 'undo') && id) commands.teach({ do: what, id });
  if (what === 'flip' && id && typeof n === 'number' && (to === 'same' || to === 'each'))
    commands.teach({ do: what, id, n, to });
}

/** 보여 주는 중과 이어서 하는 것을 보는 중은 함께 있지 않다 */
export function teachPress(
  teach: HubTeach,
  after: Pick<TeachAfter, 'done' | 'close' | 'ok'>,
  press: TeachPress,
): void {
  if (press.do === 'start') teach.start(press.name);
  if (press.do === 'done') {
    teach.done();
    after.done();
  }
  if (press.do === 'quit') {
    teach.stop();
    after.close();
  }
  if (press.do === 'ok' || press.do === 'undo') after.ok();
  if (press.do === 'undo') teach.undo(press.id);
  if (press.do === 'drop') teach.drop(press.id);
  if (press.do !== 'flip') return;
  try {
    teach.fix(press.id, [{ n: press.n, to: press.to }], { pressed: true });
  } catch (error) {
    // 그사이 지워졌거나 바뀌었다: 지금 모습을 다시 보인다
    if (!(error instanceof TeachWrong)) throw error;
    teach.show();
  }
}
