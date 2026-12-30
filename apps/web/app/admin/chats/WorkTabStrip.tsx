import type { ChatSummary } from '../../_task/types';
import { Icon } from '../../_ui/Icon';
import { ModaFace } from '../../_ui/ModaFace';
import { workState } from './work-rail';
import type { WorkTabs } from './work-tabs';

// 가운데의 탭 줄 (C2, 2026-12-30부터 앱의 탭 줄과 같은 모양): 연 작업마다 그림(도는 중이면 Moda 얼굴) · 이름 · ×, 끝에 새 작업 +.
// 오른쪽 끝에는 나란히 · 고르기 · 접어 둔 오른쪽 칸 펴기
export function WorkTabStrip({
  tabs,
  direct,
  chats,
  left,
  right,
  onPick,
  onClose,
  onNew,
  onCloseView,
  onSplit,
  onPalette,
  onFold,
}: {
  tabs: WorkTabs;
  /** 직접 연 세션의 이름 (그것을 보는 동안) */
  direct: string | null;
  chats: readonly ChatSummary[] | null;
  /** 왼쪽 · 오른쪽 칸이 펴져 있는가 */
  left: boolean;
  right: boolean;
  onPick: (id: string) => void;
  onClose: (id: string) => void;
  onNew: () => void;
  /** 진행판 · 직접 연 세션 · 새 작업 탭 닫기 (연 작업으로 돌아간다) */
  onCloseView: () => void;
  onSplit: () => void;
  onPalette: () => void;
  onFold: (side: 'left' | 'right') => void;
}) {
  return (
    <div className="work-tabs">
      {!left && (
        <button
          type="button"
          className="icon-button work-unfold"
          aria-label="왼쪽 목록 펴기"
          title="왼쪽 목록 펴기"
          onClick={() => onFold('left')}
        >
          <Icon name="panel" />
        </button>
      )}
      <div className="work-tabs-open" role="tablist" aria-label="열린 작업">
        {tabs.open.map((id) => {
          const chat = chats?.find((c) => c.id === id);
          return (
            <Tab
              key={id}
              on={!tabs.board && !tabs.direct && id === tabs.at}
              name={chat?.title ?? '…'}
              icon={
                chat?.workDir || chat?.projectId ? 'branch' : chat?.targetHubId ? 'desktop' : 'chat'
              }
              running={chat !== undefined && workState(chat) === 'run'}
              onPick={() => onPick(id)}
              onClose={() => onClose(id)}
            />
          );
        })}
        {tabs.direct && !tabs.board && (
          <Tab on name={direct ?? '…'} icon="terminal" onClose={onCloseView} />
        )}
        {(tabs.board || (tabs.at === null && !tabs.direct)) && (
          <Tab
            on
            name={tabs.board ? '진행판' : '새 작업'}
            icon={tabs.board ? 'list' : 'new'}
            onClose={tabs.board || tabs.open.length > 0 ? onCloseView : undefined}
          />
        )}
      </div>
      <button
        type="button"
        className="icon-button"
        aria-label="새 작업"
        title="새 작업 · Alt N"
        onClick={onNew}
      >
        <Icon name="plus" />
      </button>
      <span className="work-tabs-end">
        {tabs.open.length > 1 && !tabs.board && !tabs.direct && tabs.at && (
          <button
            type="button"
            className="icon-button"
            aria-pressed={tabs.split}
            aria-label="둘을 나란히"
            title="둘을 나란히 · ⌘\"
            onClick={onSplit}
          >
            <Icon name="split" />
          </button>
        )}
        <button
          type="button"
          className="icon-button"
          aria-label="작업 · 컴퓨터 고르기"
          title="작업 · 컴퓨터 고르기 · ⌘K"
          onClick={onPalette}
        >
          <Icon name="search" />
        </button>
        {!right && !tabs.board && (
          <button
            type="button"
            className="icon-button work-unfold-right"
            aria-label="오른쪽 칸 펴기"
            title="오른쪽 칸 펴기 · ⌘J"
            onClick={() => onFold('right')}
          >
            <Icon name="panel-right" />
          </button>
        )}
      </span>
    </div>
  );
}

function Tab({
  on,
  name,
  icon,
  running = false,
  onPick,
  onClose,
}: {
  on: boolean;
  name: string;
  icon: string;
  running?: boolean;
  onPick?: () => void;
  onClose?: () => void;
}) {
  return (
    <span className={on ? 'work-tab on' : 'work-tab'}>
      <button type="button" role="tab" aria-selected={on} title={name} onClick={onPick}>
        {running ? <ModaFace size={20} mood="work" /> : <Icon name={icon} />}
        <span className="clamp-1">{name}</span>
      </button>
      {onClose && (
        <button type="button" className="work-tab-x" aria-label={`${name} 닫기`} onClick={onClose}>
          <Icon name="x" />
        </button>
      )}
    </span>
  );
}
