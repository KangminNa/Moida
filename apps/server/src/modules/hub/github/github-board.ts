import { Injectable } from '@nestjs/common';
import type { HubGithubStateInput } from './hub-github.input';
import type { HubGithubState } from './hub-github.view';

// 연결된 앱마다 저장소 받기의 마지막 모습 (docs/허브.md 5d-8). 이 프로세스의 메모리에만: 로그인 코드가 들어 있고, 원본은 앱이다
@Injectable()
export class GithubBoard {
  private readonly states = new Map<string, HubGithubState>();
  private readonly waiting = new Map<string, Set<() => void>>();

  /** 앱이 알린 모습. 앞의 목록을 잃어 채울 수 없으면 두지 않고 false */
  put(hubId: string, { state, repos }: HubGithubStateInput): boolean {
    const list = repos ?? this.states.get(hubId)?.repos;
    if (!list) return false;
    this.states.set(hubId, { ...state, repos: list });
    for (const wake of [...(this.waiting.get(hubId) ?? [])]) wake();
    return true;
  }

  of(hubId: string): HubGithubState | null {
    return this.states.get(hubId) ?? null;
  }

  drop(hubId: string): void {
    this.states.delete(hubId);
  }

  /** 다음 소식까지 기다린다. ms 안에 오면 true */
  next(hubId: string, ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      const set = this.waiting.get(hubId) ?? new Set();
      this.waiting.set(hubId, set);
      const done = (came: boolean) => {
        clearTimeout(timer);
        set.delete(wake);
        if (set.size === 0 && this.waiting.get(hubId) === set) this.waiting.delete(hubId);
        resolve(came);
      };
      const wake = () => done(true);
      const timer = setTimeout(() => done(false), ms);
      set.add(wake);
    });
  }
}
