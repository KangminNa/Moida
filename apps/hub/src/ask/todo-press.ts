import type { AppCommands } from '../app-commands';
import type { AppMessage } from '../app-message';

/** 할 일 카드에서 사람이 누른 것 (8q장). version은 그 화면이 보여 준 카드의 것 */
export type TodoPress =
  | { readonly do: 'start'; readonly id: string; readonly version: number; folder: string | null }
  | {
      readonly do: 'drop' | 'finish' | 'reopen';
      readonly id: string;
      readonly version: number;
    };

/** 화면이 보낸 todo{do, id, version, folder?}. 모양이 틀리면 버린다 */
export function pressTodo(got: AppMessage, commands: Pick<AppCommands, 'todo'>): void {
  const press = readTodo(got);
  if (press) commands.todo(press);
}

function readTodo(got: AppMessage): TodoPress | null {
  const id = got.uuid('id');
  const { version } = got.msg;
  if (!id || typeof version !== 'number' || !Number.isInteger(version) || version < 1) return null;
  const what = got.str('do');
  const folder = got.str('folder')?.trim() || null;
  if (what === 'start')
    return (folder?.length ?? 0) > 500 ? null : { do: what, id, version, folder };
  return what === 'drop' || what === 'finish' || what === 'reopen'
    ? { do: what, id, version }
    : null;
}
