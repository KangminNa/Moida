import { HandError } from '../hands';
import type { ChromeLink } from './chrome-link';
import type { PageWire } from './page-wire';

/** 붙기를 기다리는 시간. 앱이 허용을 누르지 못하면 이 안에 사람이 누른다 (ms) */
const ALLOW_MS = 60_000;

/** 직접 연결한 Chrome. 꺼져 있거나 붙지 못하면 까닭을 던진다 (배운 API 8o장 · 알려 준 아이콘 8n-2장) */
export async function openWire(link: ChromeLink, signal: AbortSignal): Promise<PageWire> {
  if (!link.willing)
    throw new HandError('no_hand', 'Chrome 직접 연결이 꺼져 있어요. 그 앱의 권한 탭에서 켜요');
  const wire = link.open ?? (await link.connect(ALLOW_MS, false));
  signal.throwIfAborted();
  if (!wire) throw new HandError('no_hand', 'Chrome에 연결하지 못했어요');
  link.used();
  return wire;
}
