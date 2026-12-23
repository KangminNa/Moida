import type { Join, Owner } from '../../_account/types';
import { JoinForm } from '../../_install/JoinForm';
import { serverFetch, serverGet } from '../../_lib/server-api';

// 초대 받기 (O5a, docs/팀.md): 관리자가 준 링크 /join/<토큰>. 한 번만, 7일 동안
export const dynamic = 'force-dynamic';

export default async function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [reply, me] = await Promise.all([
    serverFetch<Join>(`/api/join/${encodeURIComponent(token)}`),
    serverGet<Owner>('/api/auth/me'),
  ]);
  const join = reply.status === 200 ? reply.data : null;
  return (
    <JoinForm
      token={token}
      join={me ? null : join}
      stop={me ? `이미 ${me.name}(으)로 로그인했어요` : stopOf(reply.status)}
      loggedIn={me !== null}
    />
  );
}

/** 초대를 쓸 수 없는 까닭. 쓸 수 있으면 null */
function stopOf(status: number): string | null {
  if (status === 200) return null;
  if (status === 410) return '이미 썼거나 기한이 지난 초대예요. 새 링크를 받아 주세요';
  if (status === 404) return '없는 초대예요. 링크를 끝까지 복사했는지 확인해 주세요';
  if (status === 429) return '잠시 뒤 다시 열어 주세요';
  return '서버에 연결하지 못했어요. 잠시 뒤 다시 열어 주세요';
}
