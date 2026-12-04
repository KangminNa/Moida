'use client';

import { api } from '../_lib/client-api';
import { useLiveValue } from '../_lib/use-live';
import type {
  CardPage,
  Quota,
  ReadersAdmin,
  RuleList,
  TermsNow,
  WeightsList,
  WriteList,
} from './types';

// 검색 화면이 함께 쓰는 읽기. 검색 모듈은 아직 이벤트를 내지 않아 쓰고 나면 화면이 다시 읽는다 (reload)

export function useCards(q: string) {
  const query = q ? `?q=${encodeURIComponent(q)}` : '';
  return useLiveValue(`search:cards:${q}`, () => api<CardPage>('GET', `/api/cards${query}`), []);
}

export function useRules() {
  return useLiveValue('search:rules', () => api<RuleList>('GET', '/api/search/rules'), []);
}

export function useWeights() {
  return useLiveValue('search:weights', () => api<WeightsList>('GET', '/api/search/weights'), []);
}

export function useWrites() {
  return useLiveValue('search:writes', () => api<WriteList>('GET', '/api/search/writes'), []);
}

export function useReaders() {
  return useLiveValue('search:readers', () => api<ReadersAdmin>('GET', '/api/readers/admin'), []);
}

export function useTermsNow() {
  return useLiveValue('search:terms', () => api<TermsNow>('GET', '/api/readers/terms'), []);
}

export function useQuota() {
  return useLiveValue('search:quota', () => api<Quota>('GET', '/api/search/quota'), []);
}
