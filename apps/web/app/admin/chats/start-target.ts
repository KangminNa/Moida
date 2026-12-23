// 새 세션을 시작할 컴퓨터 (O5a 2026-12-23, docs/팀.md): 자기 컴퓨터에서만 시작한다. "server"는 관리자의 구독으로 돌아 관리자만.
// 고른 곳이 안 되면(남의 세션을 보다가 새로 시작할 때) 관리자는 서버, 팀원은 자기 첫 컴퓨터. 팀원에게 컴퓨터가 없으면 null
export function startTarget(
  want: string,
  mine: readonly { id: string }[],
  admin: boolean,
): string | null {
  if (mine.some((h) => h.id === want)) return want;
  return admin ? 'server' : (mine[0]?.id ?? null);
}
