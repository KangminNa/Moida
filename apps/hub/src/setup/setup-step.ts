/** 앱 화면의 처음 준비에서 사람이 누른 것 (앱 → core의 setup{do, code?, tool?}). tool이 없으면 Claude */
export type SetupStep =
  | { readonly do: 'login' | 'cancel' | 'check' | 'desktop' | 'folder' | 'done' }
  | { readonly do: 'code'; readonly code: string }
  | { readonly do: 'login' | 'cancel' | 'forget'; readonly tool: 'codex' };

const PLAIN = ['login', 'cancel', 'check', 'desktop', 'folder', 'done'] as const;
const CODEX = ['login', 'cancel', 'forget'] as const;
/** 브라우저가 보여 준 코드의 모양. 터미널에 쳐 넣는 값이라 제어 문자 · 빈칸을 받지 않는다 */
const CODE = /^[A-Za-z0-9_\-.~#=+/]{8,2000}$/;

/** 모양이 틀리면 null */
export function readStep(msg: Readonly<Record<string, unknown>>): SetupStep | null {
  if (msg.tool === 'codex') {
    const own = CODEX.find((p) => p === msg.do);
    return own ? { do: own, tool: 'codex' } : null;
  }
  const plain = PLAIN.find((p) => p === msg.do);
  if (plain) return { do: plain };
  const code = msg.do === 'code' && typeof msg.code === 'string' ? msg.code.trim() : '';
  return CODE.test(code) ? { do: 'code', code } : null;
}
