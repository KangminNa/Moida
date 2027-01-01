// 팀원의 로그인으로 닿는 REST 길 (O5a 2026-12-23, docs/팀.md). 여기 없는 길에서 팀원은 방문자와 같다:
// 서비스의 권한 확인이 하나 빠져도, 새 길이 생겨도 팀원에게 저절로 열리지 않는다.
// 여기 있는 길도 서비스가 다시 본다 (자기 것만 바꾸기 assertOwns, 관리 일 assertOwner)
export class MemberRoutes {
  private static readonly OPEN: readonly string[] = [
    // 자기 계정
    'GET /api/auth/me',
    'PUT /api/auth/me/profile',
    'POST /api/auth/logout',
    'GET /api/auth/sessions',
    'POST /api/auth/sessions/:id/end',
    'POST /api/auth/sessions/end-others',
    'PUT /api/auth/password',
    'GET /api/members',
    'GET /api/join/*',
    'POST /api/join/*',
    // 자기 컴퓨터의 앱 연결 승인
    'GET /api/connect',
    'POST /api/connect/approve',
    'POST /api/connect/deny',
    // 세션: 팀 전체의 것을 읽는다
    'GET /api/sessions',
    'GET /api/session-rules',
    'PATCH /api/session-rules/:id',
    'GET /api/sessions/trail',
    'GET /api/sessions/uses',
    'GET /api/sessions/source',
    'GET /api/sessions/:id',
    'GET /api/sessions/:id/lines',
    'GET /api/sessions/:id/notes',
    'PATCH /api/session-notes/:id',
    // 대화: 읽기는 팀 전체, 쓰기 · 휴지통은 자기 것
    'GET /api/chats',
    'GET /api/chats/trash',
    'POST /api/chats',
    'GET /api/chats/:id',
    'GET /api/chats/:id/live',
    'PATCH /api/chats/:id',
    'PATCH /api/chats/:id/arrange',
    'POST /api/chats/:id/messages',
    'POST /api/chats/:id/redirect',
    'POST /api/chats/:id/stop',
    'POST /api/chats/:id/pause',
    'POST /api/chats/:id/resume',
    'POST /api/chats/:id/trash',
    'POST /api/chats/:id/restore',
    'GET /api/todo-cards',
    'POST /api/todo-cards/:id/start',
    'PATCH /api/todo-cards/:id',
    'GET /api/takeover',
    'GET /api/takeover/links',
    'GET /api/outputs/:id/file',
    'POST /api/outputs/photos',
    // 컴퓨터: 보기는 자기 것과 허락받은 것(서버가 거른다), 바꾸기 · 코드는 자기 것
    'GET /api/hubs',
    // 사람이 직접 연 세션: 도구 · 폴더 이름 · 상태만 (허브.md 5p-4)
    'GET /api/direct-sessions',
    'GET /api/hubs/:id',
    'GET /api/hubs/:id/scripts',
    'GET /api/hub-scripts/:id',
    'POST /api/hub-scripts/:id/stop',
    'POST /api/hubs/pause-all',
    'PATCH /api/hubs/:id',
    'POST /api/hubs/:id/pause',
    'POST /api/hubs/:id/procs/*/stop',
    'POST /api/hubs/:id/grants',
    'POST /api/hub-grants/:id/revoke',
    'POST /api/hub-grants/:id/restore',
    'POST /api/hubs/:id/shares',
    'POST /api/hubs/:id/sites',
    'POST /api/hub-sites/:id/remove',
    'POST /api/hub-shares/:id/revoke',
    'GET /api/reply-watches',
    'GET /api/page-shots',
    'GET /api/page-shots/:id/image',
    'POST /api/reply-watches/:id/stop',
    'GET /api/share-requests',
    'POST /api/hubs/:id/share-requests',
    'POST /api/share-requests/:id/send',
    'POST /api/share-requests/:id/allow',
    'POST /api/share-requests/:id/deny',
    'GET /api/hubs/:id/sessions',
    'POST /api/hubs/:id/sessions/auto',
    'POST /api/hubs/:id/sessions/import',
    'GET /api/hubs/:id/folders',
    'GET /api/hubs/:id/repo',
    // 자기 컴퓨터로 저장소 받기 (허브.md 5d-8)
    'GET /api/hubs/:id/repos',
    'POST /api/hubs/:id/repos',
    'GET /api/hubs/:id/workspaces',
    'GET /api/workspaces/:id',
    'GET /api/workspaces/:id/check',
    'POST /api/workspaces/:id/retry',
    'POST /api/workspaces/:id/remove',
    'GET /api/hubs/:id/changes',
    'GET /api/hubs/:id/changes/file',
    'POST /api/hubs/:id/changes/discard',
    'GET /api/hubs/:id/tree',
    'GET /api/hubs/:id/file',
    'PUT /api/hubs/:id/file',
    'GET /api/hubs/:id/ship',
    'POST /api/hubs/:id/commit',
    'POST /api/hubs/:id/push',
    // 변경 신호 (내용은 없다)
    'GET /api/stream',
  ];
  private static readonly UUID = '[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}';
  private static readonly PATTERNS = MemberRoutes.OPEN.map(
    (route) => new RegExp(`^${route.replace(/:id/g, MemberRoutes.UUID).replace(/\*/g, '[^/]+')}$`),
  );

  static open(method: string, path: string): boolean {
    const asked = `${method.toUpperCase()} ${path}`;
    return MemberRoutes.PATTERNS.some((p) => p.test(asked));
  }
}
