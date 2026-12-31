import { Injectable } from '@nestjs/common';
import type { Actor } from '../base/actor';

/** 폴더 하나가 원격에 얼마나 올라가 있는가. 수만 있고 파일 이름 · 내용은 없다 */
export interface RepoShip {
  /** 원격 저장소의 주소 (호스트/이름). 원격이 없으면 null */
  readonly remote: string | null;
  readonly branch: string | null;
  /** 그 브랜치가 원격에 있는가 */
  readonly pushed: boolean;
  /** 올리지 않은 커밋 수 · 커밋하지 않은 파일 수 */
  readonly commits: number;
  readonly files: number;
}

/** 허브를 가진 모듈(hub)이 주는 창구 */
export interface HubRepoDesk {
  /** 그 컴퓨터가 켜져 있고 앱이 원격 브랜치에서 사본을 만들 줄 아는가. 아니면 409 offline · old_app */
  assertTakes(hubId: string): void;
  /** 그 기기의 앱이 도는 컴퓨터. 앱의 기기가 아니면 null */
  ofDevice(spaceId: string, deviceId: string): Promise<string | null>;
  /** 폴더가 원격에 얼마나 올라가 있는가. 꺼져 있거나 옛 앱이거나 볼 수 없는 폴더면 null */
  shipOf(hubId: string, path: string, branch: string | null): Promise<RepoShip | null>;
  /** 폴더마다 그 저장소인가 (내 컴퓨터만). 알 수 없으면 false */
  sameRepo(
    actor: Actor,
    hubId: string,
    paths: readonly string[],
    repo: string,
  ): Promise<readonly boolean[]>;
  /** 폴더마다 사본을 만들 수 없는 까닭 (만들 수 있으면 reason null). 앱이 답하지 않으면 그 줄이 null */
  reasonsOf(
    actor: Actor,
    hubId: string,
    paths: readonly string[],
  ): Promise<readonly ({ readonly reason: string | null } | null)[]>;
}

// 세션 이어받기의 코드 (O5c 2026-12-23, docs/팀.md 8장): 남의 컴퓨터에는 올라간 만큼의 수만 묻고, 코드는 원격으로만 옮긴다.
// 대화는 task, 컴퓨터는 hub의 표라 hub가 창구를 한 번 등록한다 (HubFolders와 같은 방향)
@Injectable()
export class HubRepos {
  private desk: HubRepoDesk | null = null;

  register(desk: HubRepoDesk): void {
    if (this.desk) throw new Error('허브 저장소 창구는 한 곳만 등록해요');
    this.desk = desk;
  }

  get open(): HubRepoDesk {
    if (!this.desk) throw new Error('허브 저장소 창구를 등록한 모듈이 없어요');
    return this.desk;
  }
}
