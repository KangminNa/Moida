// 구독자 탭이 받는 모양과 화면 문구 (서버 people-views.ts의 toJSON과 같은 모양: 플러그인 화면은 서버 타입을 가져오지 못한다)

export type Gets = 'posts' | 'news' | 'notify';
export type Person = {
  id: string;
  kind: 'subscriber' | 'member';
  name: string | null;
  address: string | null;
  state: 'active' | 'pending' | 'off';
  gets: Record<Gets, boolean>;
  asked: string[];
  createdAt: string;
  lastMailAt: string | null;
};
export type PeoplePage = {
  people: Person[];
  total: number;
  page: number;
  pages: number;
  counts: { all: number; active: number; pending: number; off: number };
  direct: { max: number; today: number };
};
export type Filter = { kind: string; state: string; gets: string; q: string };
export type Mail = {
  title: string;
  kind: string;
  status: string;
  at: string | null;
  createdAt: string;
};

export const GETS: Record<Gets, string> = {
  posts: '새 글 소식',
  news: '앱 소식',
  notify: '회원 알림',
};
export const STATE: Record<Person['state'], string> = {
  active: '구독 중',
  pending: '확인 대기',
  off: '해지',
};
export const MAIL_KIND: Record<string, string> = {
  post: '새 글 소식',
  app: '앱 소식',
  direct: '직접 보냄',
  notify: '회원 알림',
  list: '목록',
};
export const SENT: Record<string, string> = {
  queued: '대기',
  sending: '보내는 중',
  sent: '보냄',
  failed: '실패',
};

export const day = (iso: string) => new Date(iso).toLocaleDateString('ko-KR');
