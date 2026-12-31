import type { AppMessage } from '../app-message';
import type { LiveSize } from './live-page';

/** 사람이 앱의 화면에서 누르고 쓴 것 */
export type LiveInput =
  | {
      readonly act: 'mouse';
      readonly kind: 'down' | 'up' | 'move';
      readonly x: number;
      readonly y: number;
      readonly count: number;
      /** 누른 채 움직인다 */
      readonly held: boolean;
    }
  | {
      readonly act: 'wheel';
      readonly x: number;
      readonly y: number;
      readonly dx: number;
      readonly dy: number;
    }
  | {
      readonly act: 'key';
      readonly key: string;
      readonly code: string;
      readonly vk: number;
      readonly mods: number;
    }
  | { readonly act: 'text'; readonly text: string }
  /** 한글처럼 아직 다 쓰지 않은 글자 */
  | { readonly act: 'ime'; readonly text: string };

/** 앱의 "브라우저" 탭에서 사람이 누른 것 (docs/허브.md 5d-10장). look 말고는 보고 있는 작업의 것이다 */
export type LivePress = { readonly do: 'live' } & (
  | {
      readonly act: 'look';
      readonly chatId: string;
      readonly copy: string | null;
      /** 탭이 보이는 중: 화면을 흘려보낸다 */
      readonly show: boolean;
    }
  | { readonly act: 'open'; readonly path: string | null; readonly size: LiveSize | null }
  | { readonly act: 'back' }
  | { readonly act: 'dialog'; readonly ok: boolean }
  | { readonly act: 'again'; readonly id: number }
  | { readonly act: 'drop'; readonly id: number }
  | { readonly act: 'drawn'; readonly n: number }
  | LiveInput
);

const TEXT_MAX = 5000;
const PATH_MAX = 1000;

/** 화면이 보낸 job{do: 'live'} 한 줄. 모양이 틀리면 null */
export function readLive(got: AppMessage): LivePress | null {
  const num = (k: string): number => {
    const v = got.msg[k];
    return typeof v === 'number' && Number.isFinite(v) ? v : Number.NaN;
  };
  const x = num('x');
  const y = num('y');
  const act = got.str('act');
  switch (act) {
    case 'look': {
      const chatId = got.uuid('chatId');
      const show = got.bool('show') === true;
      return chatId ? { do: 'live', act, chatId, copy: got.uuid('copy'), show } : null;
    }
    case 'open': {
      const path = got.str('path');
      const size = got.str('size');
      if ((path?.length ?? 0) > PATH_MAX) return null;
      return { do: 'live', act, path, size: size === 'desk' || size === 'phone' ? size : null };
    }
    case 'back':
      return { do: 'live', act };
    case 'dialog':
      return { do: 'live', act, ok: got.bool('ok') === true };
    case 'again':
    case 'drop':
      return Number.isInteger(num('id')) ? { do: 'live', act, id: num('id') } : null;
    case 'drawn':
      return Number.isInteger(num('n')) ? { do: 'live', act, n: num('n') } : null;
    case 'mouse': {
      const kind = got.str('kind');
      if (kind !== 'down' && kind !== 'up' && kind !== 'move') return null;
      if (Number.isNaN(x + y)) return null;
      const count = Math.min(3, Math.max(1, Math.round(num('count') || 1)));
      return { do: 'live', act, kind, x, y, count, held: got.bool('held') === true };
    }
    case 'wheel': {
      const [dx, dy] = [num('dx'), num('dy')];
      return Number.isNaN(x + y + dx + dy) ? null : { do: 'live', act, x, y, dx, dy };
    }
    case 'text':
    case 'ime': {
      const text = got.str('text');
      return text !== null && text.length <= TEXT_MAX ? { do: 'live', act, text } : null;
    }
    case 'key': {
      const [key, code] = [got.str('key'), got.str('code')];
      if (!key || key.length > 20 || !code || code.length > 20) return null;
      return { do: 'live', act, key, code, vk: num('vk') || 0, mods: num('mods') || 0 };
    }
    default:
      return null;
  }
}
