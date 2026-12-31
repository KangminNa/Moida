import type { AppMessage } from '../app-message';

/** 말과 함께 보내는 것 (docs/허브.md 5d-9장) */
export interface TalkMore {
  /** 서버에 올린 사진들의 id (PhotoBox) */
  readonly photos: readonly string[];
  /** 고른 모델 · 생각 정도. 빈 글은 기본, 바꾸지 않으면 null */
  readonly tune: Tune | null;
}
export interface Tune {
  readonly model: string;
  readonly effort: string;
}

/** 서버 TaskRefs.PHOTOS_MAX와 같다 */
const PHOTOS_MAX = 4;
/** 글 없이 사진만 보낸 말. 서버의 PHOTOS_ONLY와 같다 */
export const PHOTOS_ONLY = '사진을 보냈어요';

/** 붙인 사진을 말의 줄에 싣는 칸들 */
export const photoLine = (count: number | undefined, shots?: readonly string[]) =>
  count ? { photos: count, ...(shots ? { shots } : {}) } : {};

/** 화면이 보낸 줄에서 읽는다. 모양이 틀리면 null */
export function readMore({ msg, str }: AppMessage): TalkMore | null {
  const { photos = [] } = msg;
  if (!Array.isArray(photos) || photos.length > PHOTOS_MAX) return null;
  if (!photos.every((id) => typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id))) return null;
  const [model, effort] = [str('model'), str('effort')];
  if (model === null || effort === null) return { photos, tune: null };
  return model.length > 80 || effort.length > 20 ? null : { photos, tune: { model, effort } };
}

/** ask_agent에 더할 칸들 */
export function moreArgs({ photos, tune }: TalkMore): Record<string, unknown> {
  return { ...(photos.length > 0 ? { images: photos.map((id) => ({ id })) } : {}), ...tune };
}
