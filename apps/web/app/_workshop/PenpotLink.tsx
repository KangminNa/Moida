// 디자인 작업을 Penpot에서 열기 (작업장 W2c, docs/작업장.md 13.7). 서버가 팀 · 초대를 맞춘 뒤 Penpot 주소로 보낸다.
// Penpot은 다른 사이트라 새 탭으로 (웹 UX U3)
export function PenpotLink({ roomId }: { roomId: string }) {
  return (
    <a
      className="ghost"
      href={`/api/rooms/${roomId}/penpot`}
      target="_blank"
      rel="noopener noreferrer"
    >
      Penpot로 열기
    </a>
  );
}
