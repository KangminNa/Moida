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
