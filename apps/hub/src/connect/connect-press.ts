import type { AppCommands } from '../app-commands';
import type { AppMessage } from '../app-message';

const Q_MAX = 300;

/** 연결 화면에서 누른 것 (docs/MCP.md 13장): connect{do: open · close · find · site · drop · no · web, …}. 모양이 틀리면 버린다 */
export function pressConnect(got: AppMessage, commands: Pick<AppCommands, 'connect'>): void {
  const what = got.str('do');
  const q = got.str('q') ?? '';
  const url = got.str('url') ?? '';
  const id = got.uuid('id');
  if (what === 'open' || what === 'close') commands.connect({ do: what });
  if ((what === 'find' || what === 'web') && q.length <= Q_MAX) commands.connect({ do: what, q });
  if (what === 'site' && url && url.length <= 2000)
    commands.connect({ do: 'site', url, name: (got.str('name') ?? '').slice(0, 40) });
  const site = got.str('site') ?? '';
  if (what === 'no' && site && site.length <= 253) commands.connect({ do: 'no', site });
  if (what === 'drop' && id) commands.connect({ do: 'drop', id });
}
