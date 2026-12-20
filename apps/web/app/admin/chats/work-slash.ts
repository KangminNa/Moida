// 작업 화면의 빗금 명령 (C2 2026-12-18): 입력 칸의 첫 글자가 /면 Moda에게 보내지 않고 화면이 한다.
// 모르는 명령은 그대로 Moda에게 간다 (/로 시작하는 보통 말일 수 있다)

/** 등급 (서버 ModelTier.CHOICES의 fast · normal · best) */
const TIERS = ['fast', 'normal', 'best'] as const;

export type WorkSlash =
  | { cmd: 'new'; text: string }
  | { cmd: 'pc'; name: string }
  | { cmd: 'cd'; path: string | null }
  | { cmd: 'model'; tier: (typeof TIERS)[number] | null }
  | { cmd: 'stop' }
  | { cmd: 'pause' };

/** 입력 칸에 / 를 치면 뜨는 목록 (다시 그리기 2026-12-18): 명령 · 하는 일 */
export const WORK_SLASH: readonly { cmd: string; label: string }[] = [
  { cmd: 'new', label: '새 세션 (뒤에 글이면 그 글로 시작)' },
  { cmd: 'pc', label: '일할 컴퓨터 바꾸기 (이름)' },
  { cmd: 'cd', label: '작업 폴더 바꾸기 (경로, - 면 빼기)' },
  { cmd: 'model', label: '모델 등급 fast · normal · best' },
  { cmd: 'stop', label: '지금 일 멈추기' },
  { cmd: 'pause', label: 'Moda 잠깐 멈춤 · 다시' },
];

/** 빗금 명령 하나를 읽는다. 명령이 아니면 null */
export function readSlash(message: string): WorkSlash | null {
  const m = /^\/([a-z]+)(?:\s+([\s\S]*))?$/.exec(message.trim());
  if (!m) return null;
  const rest = (m[2] ?? '').trim();
  switch (m[1]) {
    case 'new':
      return { cmd: 'new', text: rest };
    case 'pc':
      return { cmd: 'pc', name: rest };
    case 'cd':
      // 경로는 그대로 서버에 (다듬기 · 권한은 서버가 본다). - 면 폴더를 뺀다, 비면 명령이 아니다
      if (!rest) return null;
      return { cmd: 'cd', path: rest === '-' ? null : rest };
    case 'model': {
      const tier = TIERS.find((t) => t === rest.toLowerCase());
      return { cmd: 'model', tier: tier ?? null };
    }
    case 'stop':
      return rest ? null : { cmd: 'stop' };
    case 'pause':
      return rest ? null : { cmd: 'pause' };
    default:
      return null;
  }
}

/** /pc의 이름으로 컴퓨터를 고른다: "server" · "서버"면 이 서버, 아니면 이름이 같은 것 → 앞이 같은 것 하나. 못 고르면 undefined */
export function pickComputer(
  name: string,
  hubs: readonly { id: string; name: string }[],
): string | undefined {
  const want = name.trim().toLowerCase();
  if (!want) return undefined;
  if (want === 'server' || want === '서버') return 'server';
  const same = hubs.filter((h) => h.name.toLowerCase() === want);
  if (same.length === 1) return same[0]?.id;
  const front = hubs.filter((h) => h.name.toLowerCase().startsWith(want));
  return front.length === 1 ? front[0]?.id : undefined;
}
