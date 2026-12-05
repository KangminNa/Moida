'use client';

import { useState } from 'react';
import type { Topic } from '../../../_search/types';

/** 보낼 본문 (requestId · version은 패널이 붙인다) */
export interface FeedDraft {
  topicId: string;
  name: string;
  url: string;
  key: string;
  itemsPath: string;
  fields: Record<string, string>;
  kind: string;
  sourceName: string;
  license: string;
}

const KINDS = [
  ['event', '행사'],
  ['place', '장소'],
  ['policy', '정책 · 지원'],
  ['notice', '공지'],
  ['fact', '사실'],
  ['news', '뉴스'],
] as const;

const MAIN = [
  ['title', '제목', '{title}'],
  ['line', '한 줄', '{addr1} · {eventstartdate}'],
  ['url', '출처 주소', 'https://example.org/detail?id={contentid}'],
  ['startsOn', '시작 날짜', '{eventstartdate}'],
  ['endsOn', '끝 날짜', '{eventenddate}'],
] as const;

/** "이름=틀" 줄들 → fact.<이름> 칸 */
function factsOf(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const at = line.indexOf('=');
    if (at <= 0) continue;
    out[`fact.${line.slice(0, at).trim()}`] = line.slice(at + 1).trim();
  }
  return out;
}

// API 수집 더하기 (docs/검색.md 13f): 공공데이터 API의 JSON 답을 칸 맞추기로 카드에 넣는다.
// 주소의 {key}는 서비스 키, {date}는 오늘(YYYYMMDD). 틀의 {자리}는 항목 안의 이름 (점으로 잇기)
export function FeedForm({
  topics,
  busy,
  onSubmit,
}: {
  topics: readonly Topic[];
  busy: boolean;
  onSubmit: (draft: FeedDraft) => void;
}) {
  const [topicId, setTopicId] = useState(topics[0]?.id ?? '');
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [itemsPath, setItemsPath] = useState('response.body.items.item');
  const [main, setMain] = useState<Record<string, string>>({ title: '', line: '', url: '' });
  const [facts, setFacts] = useState('');
  const [kind, setKind] = useState('event');
  const [sourceName, setSourceName] = useState('');
  const [license, setLicense] = useState('공공누리 1유형');

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const fields = Object.fromEntries(Object.entries(main).filter(([, v]) => v.trim() !== ''));
    onSubmit({
      topicId,
      name,
      url,
      key,
      itemsPath,
      fields: { ...fields, ...factsOf(facts) },
      kind,
      sourceName,
      license,
    });
  }

  return (
    <form className="form" onSubmit={submit}>
      <label className="field">
        <span>주제 칸</span>
        <select
          className="input"
          value={topicId}
          onChange={(e) => setTopicId(e.target.value)}
          required
        >
          {topics.map((t) => (
            <option key={t.id} value={t.id}>
              {t.category} · {t.region === '' ? '전국' : t.region}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>이름</span>
        <input
          className="input"
          value={name}
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
          required
        />
      </label>
      <label className="field">
        <span>주소</span>
        <input
          className="input"
          value={url}
          maxLength={2000}
          placeholder="https://apis.data.go.kr/…?serviceKey={key}&_type=json"
          onChange={(e) => setUrl(e.target.value)}
          required
        />
        <small>
          https만. {'{key}'}는 서비스 키, {'{date}'}는 오늘(YYYYMMDD). JSON으로 받는 칸을 넣어
          주세요
        </small>
      </label>
      <label className="field">
        <span>서비스 키</span>
        <input
          className="input"
          type="password"
          autoComplete="off"
          value={key}
          maxLength={1000}
          onChange={(e) => setKey(e.target.value)}
        />
        <small>서버 키로 잠가 두고 화면 · AI에 보이지 않아요</small>
      </label>
      <label className="field">
        <span>항목 자리</span>
        <input
          className="input"
          value={itemsPath}
          maxLength={200}
          onChange={(e) => setItemsPath(e.target.value)}
        />
        <small>답에서 항목 배열이 있는 곳 (점으로 잇기)</small>
      </label>
      {MAIN.map(([field, label, hint]) => (
        <label className="field" key={field}>
          <span>{label}</span>
          <input
            className="input"
            value={main[field] ?? ''}
            maxLength={300}
            placeholder={hint}
            onChange={(e) => setMain({ ...main, [field]: e.target.value })}
            required={field === 'title' || field === 'line' || field === 'url'}
          />
        </label>
      ))}
      <label className="field">
        <span>사실 칸</span>
        <textarea
          className="input"
          rows={3}
          value={facts}
          placeholder={'place={addr1}\nhost={sponsor1}'}
          onChange={(e) => setFacts(e.target.value)}
        />
        <small>
          한 줄에 이름=틀, 8개까지 (time · place · address · price · free · host · age · deadline)
        </small>
      </label>
      <label className="field">
        <span>종류</span>
        <select className="input" value={kind} onChange={(e) => setKind(e.target.value)}>
          {KINDS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>출처 이름</span>
        <input
          className="input"
          value={sourceName}
          maxLength={200}
          onChange={(e) => setSourceName(e.target.value)}
          required
        />
      </label>
      <label className="field">
        <span>이용 조건</span>
        <input
          className="input"
          value={license}
          maxLength={60}
          onChange={(e) => setLicense(e.target.value)}
        />
        <small>원문 약관에서 AI 입력 · 저장 · 출처 표시를 확인한 API만 넣어요</small>
      </label>
      <button className="cta" type="submit" disabled={busy || topicId === ''}>
        {busy ? '더하는 중' : 'API 더하기'}
      </button>
    </form>
  );
}
