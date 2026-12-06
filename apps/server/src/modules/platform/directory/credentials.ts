import { Injectable } from '@nestjs/common';

/** 자격을 가진 모듈(task)이 주는 읽기 · 넘겨받기. 부를 때마다 자기 연결로 (트랜잭션 밖) */
interface CredentialHandle {
  /** 그 공간에서 지금 쓸 수 있는 토큰 (푼 값). 없으면 null */
  token(spaceId: string): Promise<string | null>;
  /** 옛 플러그인 설정에 있던 토큰을 넘겨받는다 (목록 파일의 moved). 받아 적었으면 true */
  adopt(value: string): Promise<boolean>;
}

// 바깥 서비스의 자격 (M1, 2026-12-06, docs/MCP.md 9장): 토큰은 MCP 목록 한 곳에서 넣고 기능 패키지는 빌려 쓴다.
// GitHub 토큰은 task의 MCP 항목(GitHub)에 잠겨 있고 code-github는 task를 가져오지 않는다. task가 시작할 때 종류마다
// 읽기를 등록하고, 플러그인은 PluginContext.credential(종류)로 쓸 때마다 묻는다. platform은 토큰이 어디 있는지 모른다
@Injectable()
export class Credentials {
  private readonly handles = new Map<string, CredentialHandle>();

  /** 자격을 가진 모듈이 종류마다 한 번 등록한다 */
  register(kind: string, handle: CredentialHandle): void {
    if (this.handles.has(kind)) throw new Error(`자격 ${kind}은(는) 한 곳만 등록해요`);
    this.handles.set(kind, handle);
  }

  /** 등록한 곳이 없으면 토큰도 없다 */
  token(kind: string, spaceId: string): Promise<string | null> {
    const handle = this.handles.get(kind);
    return handle ? handle.token(spaceId) : Promise.resolve(null);
  }

  /** 등록한 곳이 없으면 넘겨받지 않는다 (옛 설정은 그대로 남아 다음 시작에 다시) */
  adopt(kind: string, value: string): Promise<boolean> {
    const handle = this.handles.get(kind);
    return handle ? handle.adopt(value) : Promise.resolve(false);
  }
}
