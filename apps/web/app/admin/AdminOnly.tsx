'use client';

import type { ReactNode } from 'react';
import { useTeam } from '../_account/team';

/** 관리자에게만 보이는 자리 (O5a). 막는 일은 서버가 한다 */
export function AdminOnly({ children }: { children: ReactNode }) {
  return useTeam().admin ? children : null;
}
