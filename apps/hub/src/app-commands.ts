import type { Tool } from '@moida/transcript';
import type { JobPress } from './ask/job-press';
import type { PhotoPress } from './ask/photo-box';
import type { TalkMore } from './ask/talk-more';
import type { TodoPress } from './ask/todo-press';
import type { HeldPress } from './auto/held-sends';
import type { AutoPress } from './auto/hub-autos';
import type { BuddyChoice } from './buddy/buddy-prefs';
import type { ConnectPress } from './connect/hub-connects';
import type { GithubPress } from './github/github-press';
import type { SetupStep } from './setup/setup-step';
import type { ShareMark } from './share/share-book';
import type { TeachPress } from './teach/teach-press';
import type { WalkPress } from './walk/walk-press';

/** 앱 화면에서 사람이 누를 수 있는 것 (앱 → core). 메시지 모양은 app-bridge.ts */
export interface AppCommands {
  pause(paused: boolean): void;
  grantOff(grantId: string): void;
  /** 웹에서 준 새 권한에 답하기 (5z-4장) */
  grantAnswer(grantId: string, ok: boolean): void;
  stop(scriptId: string): void;
  watch(open: boolean): void;
  quit(): void;
  /** 서버 주소로 로그인 (브라우저로 승인, H1b) */
  login(site: string): void;
  /** 열쇠를 지우고 로그인 전으로 */
  logout(): void;
  /** 오래 도는 명령 하나 끄기 (H3b) */
  procStop(procId: string): void;
  /** 덮어쓰기 전 사본 하나를 되돌리기 (H3b) */
  undo(id: string): void;
  /** macOS 권한의 묻는 창 띄우기 (사람이 누를 때만, H4b) */
  osPermAsk(): void;
  /** 켰는데도 꺼짐일 때: 이 앱의 권한 기록을 지우고 다시 묻기 */
  osPermReset(): void;
  /** 시스템 설정의 손쉬운 사용 · 화면 기록 칸 열기 */
  osPermOpen(pane: 'accessibility' | 'screen'): void;
  /** 이 컴퓨터의 세션 파일을 다시 찾기 (T6) */
  sessionsScan(): void;
  /** 아직 보내지 않은 세션을 서버로 가져오기 (사람이 누를 때만, T6) */
  sessionsImport(): void;
  /** 세션 저절로 모으기 켜기 · 끄기 · 도구 고르기 (B1). from은 처음 켤 때 지금부터 · 전부 */
  sessionsAuto(on: boolean, from: 'now' | 'all' | null, tools: Tool[] | null): void;
  /** 모으지 않을 폴더 (O5a): 고를 폴더 찾기 · 하나 더하기(on) · 빼기 */
  skipLook(): void;
  skipFolder(path: string, on: boolean): void;
  /** 내 Claude 로그인 (O5a): claude setup-token의 토큰. null이면 지운다 */
  claudeLogin(token: string | null): void;
  /** 처음 준비 (2026-12-26): Claude Code 설치 · 로그인 · 확인 · 취소. 모양이 틀린 것은 null */
  setup(step: SetupStep | null): void;
  /** 지난 세션을 붙일 도구 고르기 (F1). 비면 끈다 */
  share(tools: Tool[]): void;
  /** Moda에게 맡길 도구 고르기 (A2). 비면 끈다 */
  handoff(tools: Tool[]): void;
  /** Claude Code 비밀값 가리기 켜기 · 끄기 */
  mask(on: boolean): void;
  /** 직접 연 세션도 보기 켜기 · 끄기 (5p-3) */
  direct(on: boolean): void;
  /** 같은 파일을 고치는 세션의 카드에서 알겠어요 (5p-6) */
  overlapOk(id: string): void;
  /** Chrome 직접 연결 켜기 · 끄기. null이면 지금 연결 (8n장) */
  page(on: boolean | null): void;
  /** Moda 자리 고르기 (5i-2장). 모르는 값은 버린다 */
  seat(side: string | null): void;
  /** 배운 순서 하나 지우기 (5m-2장) */
  sheetOff(id: string): void;
  /** 알려 준 아이콘 이름 하나 지우기 (8n-2장) */
  labelOff(id: string): void;
  /** 사이트 지도 하나 지우기. id는 사이트 (8n-6장) */
  mapOff(id: string): void;
  /** 배운 읽기 API 하나 지우기 (8o장) */
  siteApiOff(id: string): void;
  /** 새것 확인 켜고 끄기. null이면 지우기 (8p장) */
  siteFlow(id: string, on: boolean | null): void;
  /** 붙인 회차 고치기 (F3): 안 맞음 · 다시 보내지 않기. 되돌리기는 웹에서만 */
  shareMark(at: ShareMark): void;
  /** 입력창의 말을 Moda에게 (T7). 대화가 있으면 이어서, redirect면 하던 차례를 바꿔서 (H4h) */
  ask(text: string, redirect: boolean, more: TalkMore): void;
  /** 대화에 붙일 사진 (5d-9장) */
  photo(press: PhotoPress): void;
  /** 멈춤 단축키 · 트레이의 멈추기 (H4h): 이 컴퓨터의 스크립트 · 셸을 멈추고 서버에 알린다 */
  halt(reason: 'hotkey' | 'tray'): void;
  /** 미리 보기 모드 켜기 · 끄기 (H4h) */
  preview(on: boolean): void;
  /** 새 대화로 시작 (T7) */
  askNew(): void;
  /** 작업 목록이 보이는가 */
  works(open: boolean): void;
  /** 대화 하나의 도는 일 멈추기 */
  workStop(chatId: string): void;
  /** 코드 · 데스크톱 화면의 작업 열기 · 말하기 (5d-2) */
  job(press: JobPress): void;
  /** 프로젝트 추가: GitHub 로그인 · 고르기 · 받기 (5d-7장) */
  github(press: GithubPress): void;
  /** 할 일 카드의 시작 · 안 함 · 끝냄 · 되돌리기 (8q장) */
  todo(press: TodoPress): void;
  /** 멈춰 둔 보내기: 보내기 · 화면 열기 · 이번은 넘기기 (8r장) */
  held(press: HeldPress): void;
  /** 자동화: 지금 한 번 · 켜기 · 끄기 */
  auto(press: AutoPress): void;
  /** 연결 화면: 찾기 · 사이트 더하기 · 빼기 · 웹에서 (docs/MCP.md 13장) */
  connect(press: ConnectPress): void;
  /** 메뉴 알아보기 (8n-9장) */
  walk(press: WalkPress): void;
  /** 한 번 보여 주기: 시작 · 다 했어요 · 그만두기 · 고치기 · 버리기 (8r-2장) */
  teach(press: TeachPress): void;
  /** 컴퓨터를 켤 때 Moida도 켜기 */
  startup(on: boolean): void;
  /** 웹에서 보기 (5f): 사람이 쓰는 브라우저로 연다. chatId면 그 세션을 (V2) */
  web(chatId: string | null): void;
  /** 지켜보는 대화의 답 (V5b): 보내기 · 보내지 않기. text면 고쳐서 */
  answer(draftId: string, send: boolean, text: string | null): void;
  /** 지켜보기 그만두기 (V5b) */
  watchOff(watchId: string): void;
  /** O.D 숨기기: 지금 하는 일이 끝날 때까지 (V2) */
  buddyHide(): void;
  /** O.D 보이기 · 생각 보이기 · 일이 없을 때도 두기 (V2 · 5p-2) */
  buddyPrefs(choice: Partial<BuddyChoice>): void;
}
