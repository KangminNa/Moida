import type { AppCommands } from '../app-commands';
import type { AppMessage } from '../app-message';

/** 자동화 화면에서 누른 것 (docs/허브.md 8r장): held{do, id} · auto{do, id, version} · startup{on}. 모양이 틀리면 버린다 */
export function pressAuto(
  got: AppMessage,
  commands: Pick<AppCommands, 'held' | 'auto' | 'startup'>,
): void {
  const { type, version } = got.msg;
  const id = got.uuid('id');
  const what = got.str('do');
  const on = got.bool('on');
  if (type === 'startup' && on !== null) commands.startup(on);
  if (type === 'held' && id && (what === 'send' || what === 'open' || what === 'skip'))
    commands.held({ do: what, id });
  if (type !== 'auto' || !id || typeof version !== 'number' || !Number.isInteger(version)) return;
  if (what === 'run' || what === 'on' || what === 'off') commands.auto({ do: what, id, version });
}
