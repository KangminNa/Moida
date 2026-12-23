'use client';

import { createContext, type ReactNode, useContext, useMemo } from 'react';
import { type ApiReply, api } from '../_lib/client-api';
import { type LiveValue, useLiveValue } from '../_lib/use-live';
import type { MemberList, Owner } from './types';

// 서버 하나 = 팀 하나 (O5a 2026-12-23, docs/팀.md): 나는 관리자인가, 이것은 내 것인가, 누구의 것인가.
// 세션 · 컴퓨터의 주인은 ownerId이고 null이면 관리자의 것이다. 콘솔 틀(AdminShell)이 한 번 읽어 모든 화면에 준다.
// 화면에서 감추는 것은 헷갈리지 않게 하려는 것이고, 막는 일은 서버가 한다

/** left: 내보낸 사람 */
export type Person = { ownerId: string | null; name: string; left: boolean };

type Team = {
  admin: boolean;
  /** 관리자 말고 다른 사람이 있는가 (혼자 쓰면 이름을 보이지 않는다) */
  many: boolean;
  /** 사람들. 나부터, 그다음 관리자 · 들어온 차례 (내보낸 사람도: 남긴 세션이 있다) */
  people: readonly Person[];
  mine: (ownerId: string | null) => boolean;
  /** 내 것이 아니면 주인의 이름, 내 것이거나 혼자면 null */
  ownerOf: (ownerId: string | null) => string | null;
};

const ALONE: Team = {
  admin: true,
  many: false,
  people: [],
  mine: () => true,
  ownerOf: () => null,
};
const TeamContext = createContext<Team>(ALONE);

export function useTeam(): Team {
  return useContext(TeamContext);
}

/** 팀원들. 바뀌는 신호가 없어 처음과 다시 읽기에만 읽는다 */
export function useMembers() {
  return useLiveValue('members', () => api<MemberList>('GET', '/api/members'), null);
}

export function TeamProvider({
  me,
  children,
}: {
  me: Pick<Owner, 'id' | 'role'>;
  children: ReactNode;
}) {
  const members = useMembers().data?.members;
  const { id, role } = me;
  const team = useMemo((): Team => {
    const admin = role === 'admin';
    const mine = (ownerId: string | null) => ownerId === (admin ? null : id);
    const people = (members ?? [])
      .map((m) => ({
        ownerId: m.role === 'admin' ? null : m.id,
        name: m.name,
        left: m.endedAt !== null,
      }))
      .sort((a, b) => Number(mine(b.ownerId)) - Number(mine(a.ownerId)));
    return {
      admin,
      many: !admin || people.length > 1,
      people,
      mine,
      ownerOf: (ownerId) =>
        mine(ownerId)
          ? null
          : (people.find((p) => p.ownerId === ownerId)?.name ?? (ownerId ? '팀원' : '관리자')),
    };
  }, [members, id, role]);
  return <TeamContext.Provider value={team}>{children}</TeamContext.Provider>;
}

/** 관리자만 읽는 값. 팀원의 화면에서는 부르지 않고 null (승인 · 프로젝트 · 사용량처럼 서버가 팀원에게 주지 않는 것) */
export function useAdminValue<T>(
  key: string,
  read: () => Promise<ApiReply<T>>,
  topics: readonly string[] | null,
): LiveValue<T | null> {
  const { admin } = useTeam();
  return useLiveValue<T | null>(
    key,
    admin ? read : async () => ({ ok: true, data: null }),
    admin ? topics : null,
  );
}
