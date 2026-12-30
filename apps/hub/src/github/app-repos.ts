import type { HubRest } from '../ship/app-pulls';

/** 등록한 프로젝트 */
export interface Registered {
  readonly projectId: string | null;
  readonly note: string | null;
}

const ONLY_HERE = '이 컴퓨터에서는 바로 쓸 수 있어요';

/**
 * 받은 저장소를 서버의 프로젝트로 (code-github의 POST /app/repos). 서버도 자기 GitHub 연결로 볼 수 있어야 한다.
 * note는 등록하지 못했을 때 사람에게 알릴 한 줄. 등록하지 못해도 이 컴퓨터에서는 쓴다
 */
export async function registerRepo(server: HubRest, repo: string): Promise<Registered> {
  const got = await server.rest('POST', '/api/p/code-github/app/repos', { repo }).catch(() => null);
  const only = (why: string) => ({ projectId: null, note: `${ONLY_HERE}. ${why}` });
  if (!got) return only('서버에 닿지 않아 웹의 프로젝트에는 더하지 못했어요');
  const { reason, scope, projectId } = got.body;
  if (got.status < 300)
    return { projectId: typeof projectId === 'string' ? projectId : null, note: null };
  if (got.status === 403 && scope === 'owner')
    return only('웹의 프로젝트에는 관리자가 더할 수 있어요');
  if (reason === 'code_credential')
    return only('웹에서도 보려면 웹 콘솔의 설정 › 연결에서 GitHub를 연결해 주세요');
  if (reason === 'forge_refused')
    return only('서버의 GitHub 연결로는 볼 수 없어 웹의 프로젝트에는 더하지 못했어요');
  return only('웹의 프로젝트에는 더하지 못했어요. 서버를 업데이트해야 할 수 있어요');
}
