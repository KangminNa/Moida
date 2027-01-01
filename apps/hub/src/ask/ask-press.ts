import type { AppCommands } from '../app-commands';
import type { AppMessage } from '../app-message';
import { pressConnect } from '../connect/connect-press';
import { pressTeach } from '../teach/teach-press';
import { pressWalk } from '../walk/walk-press';
import { pressAuto } from './auto-press';
import { pressJob } from './job-press';
import { readPhoto } from './photo-box';
import { readMore } from './talk-more';
import { pressTodo } from './todo-press';

/** 화면에서 Moda에게 시키는 줄들: O.D의 말 · 작업 · 할 일 카드 · 자동화 · 연결 · 붙인 사진. 모양이 틀리면 버린다 */
export function pressAsk(got: AppMessage, commands: AppCommands): void {
  const { type } = got.msg;
  if (type === 'ask') {
    const text = got.str('text') ?? '';
    const more = readMore(got);
    if (more && (text || more.photos.length > 0))
      commands.ask(text, got.bool('redirect') === true, more);
  }
  if (type === 'askNew') commands.askNew();
  const open = got.bool('open');
  if (type === 'works' && open !== null) commands.works(open);
  const chatId = got.uuid('chatId');
  if (type === 'workStop' && chatId) commands.workStop(chatId);
  pressAuto(got, commands);
  if (type === 'connect') pressConnect(got, commands);
  if (type === 'walk') pressWalk(got, commands);
  if (type === 'teach') pressTeach(got, commands);
  if (type === 'todo') pressTodo(got, commands);
  if (type === 'job') pressJob(got, commands);
  const photo = type === 'photo' ? readPhoto(got) : null;
  if (photo) commands.photo(photo);
}
