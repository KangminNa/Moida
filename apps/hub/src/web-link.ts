/** 웹에서 볼 주소 (docs/허브.md 5f장): 이 컴퓨터의 작업 화면, chatId면 그 세션까지. 앱은 로그인을 대신하지 않는다 */
export function webLink(
  server: string | null,
  hubId: string | null,
  chatId: string | null = null,
): string | null {
  if (!server) return null;
  const query = new URLSearchParams({
    ...(hubId ? { pc: hubId } : {}),
    ...(chatId ? { open: chatId, at: chatId } : {}),
  }).toString();
  return `${server.replace(/\/+$/, '')}/admin${query ? `?${query}` : ''}`;
}

/** 웹 콘솔의 연결 화면 (docs/MCP.md 13장). q면 그것을 찾은 채로 */
export function connectLink(server: string | null, q: string): string | null {
  if (!server) return null;
  const query = q ? `?${new URLSearchParams({ q })}` : '';
  return `${server.replace(/\/+$/, '')}/admin/external-tools${query}`;
}
