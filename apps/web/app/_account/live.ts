'use client';

import { api } from '../_lib/client-api';
import { useLiveValue } from '../_lib/use-live';
import type { DeviceList, MembersAdmin, Owner, SpaceInfo, TermsNow } from './types';

// 여러 화면이 함께 쓰는 읽기 (account).

/** 기기가 연결되거나 끊길 때의 신호. 권한을 바꾸거나 토큰을 만들 때는 신호가 없다 */
const DEVICE_TOPICS = ['account.device.*'];

/** 기기 목록. 끊은 기기도 들어 있다 */
export function useDevices() {
  return useLiveValue('devices', () => api<DeviceList>('GET', '/api/devices'), DEVICE_TOPICS);
}

/** 로그인한 관리자와 화면에 보일 이름 (승인 도장 · 대화). 신호가 없어 처음과 다시 연결될 때만 읽는다 */
export function useMe() {
  return useLiveValue('me', () => api<Owner>('GET', '/api/auth/me'), []);
}

/** 블로그 정보. 변경 신호가 없어 처음과 다시 연결될 때만 읽는다 */
export function useSpace() {
  return useLiveValue('space', () => api<SpaceInfo>('GET', '/api/space'), []);
}

/** 회원 수 · 최근 가입 (관리자). 가입 신호가 없어 열 때 읽는다 */
export function useMembers() {
  return useLiveValue('members', () => api<MembersAdmin>('GET', '/api/members/admin'), []);
}

/** 약관 둘의 지금 버전 */
export function useTermsNow() {
  return useLiveValue('terms', () => api<TermsNow>('GET', '/api/members/terms'), []);
}
