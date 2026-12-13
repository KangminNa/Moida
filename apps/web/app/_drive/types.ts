import type {
  FileShareListView,
  FileShareView,
} from '../../../server/src/modules/drive/share/file-share.view';
import type {
  DriveDocView,
  DriveFileDetailView,
  DriveFileView,
  DriveFolderView,
  DriveListView,
  DriveTrashView,
  DriveTreeView,
} from '../../../server/src/modules/drive/tree/drive.view';

// 파일(drive)의 응답 모양 (파일 D1 · D2, 2026-12-11): 서버 view에서 그대로 가져온다

export type DriveFolder = ReturnType<DriveFolderView['toJSON']>;
export type DriveFile = ReturnType<DriveFileView['toJSON']>;
export type DriveFileDetail = ReturnType<DriveFileDetailView['toJSON']>;
export type DriveList = ReturnType<DriveListView['toJSON']>;
export type DriveTree = ReturnType<DriveTreeView['toJSON']>;
export type DriveTrash = ReturnType<DriveTrashView['toJSON']>;
export type DriveDoc = ReturnType<DriveDocView['toJSON']>;
export type FileShare = ReturnType<FileShareView['toJSON']>;
export type FileShareList = ReturnType<FileShareListView['toJSON']>;
