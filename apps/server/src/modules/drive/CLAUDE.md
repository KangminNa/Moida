# drive 모듈

## 하는 일
관리자의 파일 (파일 D1, 2026-12-11): 폴더 나무 · 파일 올리기 · 버전 · 휴지통 · 프로젝트 폴더. 원본은 Moida다 (구글 문서 · 시트는 나중에 가져오기 · 내보내기만).
화면(웹 `admin/drive` · `_drive`, 프로젝트의 `ProjectDriveBox`)은 이 모듈의 길만 부른다. 문서 편집은 D2, AI 도구는 D4(2026-12-11, `DriveTools`를 mcp가 모은다).

## 소유 데이터
스키마 `drive`: folders, files, file_revisions(추가만), file_sources(비춘 파일의 원본, F2), doc_drafts(덮어씀), file_shares(공유 링크, 2026-12-13)

## 데이터 묶음
- 폴더 · 파일 (`tree/`): `DriveFolder` · `DriveFile`(엔티티), 쓰기는 `DriveFolderService` · `DriveFileService`, 읽기는 `DriveQuery` 하나.
  - 쓰기는 모두 공간 잠금(`DriveFolderRepository.lockSpace`, advisory) 안에서 나무를 읽고 정한다: 같은 자리 같은 이름(대소문자 없이, NFC) 409 `name_taken`,
    깊이 8 넘음 422 `too_deep`, 자기 아래로 옮기기 422 `cycle`, 휴지통의 폴더 아래로 404. 프로젝트 폴더는 프로젝트마다 하나(409 `project_folder`). 프로젝트 폴더는 서버가 만든다(F1, 2026-12-12, `ProjectFolders` · `DriveFolderService.ensureProject`): 맨 위에 프로젝트 이름(겹치면 " · 프로젝트", " · 프로젝트 2" …)과 하위 문서 · 디자인 · 코드 · 영상 · 기타. 요청 id `project:<id>` · `project:<id>:<키>`라 관리자가 휴지통에 보낸 것은 다시 만들지 않는다(원칙 3). 있던 프로젝트는 마이그레이션 `20261212110000_drive_project_folders`가 한 번 채웠다
  - 휴지통은 `deleted_at` 표시만. 아주 지우는 길은 없다 (원칙 2). 휴지통의 폴더 아래 것은 보이지 않고, 되살릴 때 같은 이름이 생겼으면 409
  - 같은 requestId는 처음 것(이름 · 자리 · 내용이 다르면 409 `request_reused`)
- 프로젝트 파일로 비추기 (F2, 2026-12-12, `DriveMirrorService` · `MirrorPlace` · `FileSource`, 폴더 · 파일 묶음): 결과물(`task.output.filed`) · 작업 결과물 버전(`workshop.item.filed`)을 그 프로젝트 폴더의 하위 폴더(`MirrorPlace.keyOf`: 문서 · 디자인 · 영상 · 기타, 하위 폴더가 없으면 맨 위)에 파일로. 내용은 복사하지 않는다(같은 해시, 글은 문서 버전). 원본 하나 = 파일 하나(`file_sources`, 요청 id `mirror:<종류>:<id>`), 원본의 새 버전이면 그 파일에 버전(`last_n`으로 한 번만). 파일이 휴지통에 있거나 마지막 버전을 관리자가 만들었으면 멈춘다(`detached_at`, 원칙 3). 프로젝트 폴더가 없으면(휴지통) 만들지 않는다. 비춘 버전은 made_by `mirror`라 쓴 양에 세지 않는다. 백업에는 `file_sources`를 싣지 않는다(되살린 파일은 보통 파일)
- 내용: `BlobStore`(platform). 올리기는 트랜잭션 밖에서 흘려 받고(`saveStream`, 파일 하나 100MB, 빈 파일 422), 한도(`DrivePolicy.assertRoom`: 공간 전체 `MOIDA_DRIVE_MAX_GB` · 디스크 여유 `MOIDA_DISK_RESERVE_GB`)는 짧은 트랜잭션 안에서 본다.
  형식은 앞부분으로 알아본 것(그림 · PDF · 영상)만 믿고, 나머지는 이름의 확장자 목록(`DrivePolicy.mimeOf`, 미리 보기 되는 형식은 없다). 미리 보기(`inline=1`)는 `canInline`만, 내려줄 때 `nosniff` · `sandbox` CSP
- 버전: 올릴 때와 새 버전마다 `file_revisions` 한 줄(`DriveFileRepository.keep`). 쓴 양은 이 표의 blob 크기 합
- 문서 (D2): kind doc 파일. 버전마다 `body_md` · `note`(`DriveFile.write` · `saveDoc`, 본문 480KB 넘으면 413, 문서가 아니면 422 `not_doc`). 받기는 `.md`
- 도구 (D4, `tree/drive-file.tool.ts`, 작업 토큰만): `drive { folder_id?, project_id?, query? }`(`DriveQuery.find`, query면 살아 있는 것만 이름으로 50개) · `drive_read`(`DriveQuery.read`: 문서 md, text/* · JSON은 480KB까지, 나머지는 정보만 `not_text` · `too_large`) · `drive_put`(`DriveFileService.put`, 편집자 `DriveFile.moda(taskId)`).
  Moda는 자기가 만든 문서(버전 1의 made_by, `DriveFileRepository.firstMaker`)에만 버전을 더한다: 관리자의 문서는 403 `owner_file`. 프로젝트 폴더가 없으면(관리자가 휴지통에 보냄) 404 `no_project_folder`(폴더를 만들지 않는다). 새 문서면 같은 트랜잭션에서 기록 알림 `drive.moda_put`(`DriveNotices`). 지우기 · 옮기기 · 올리기 도구는 없다. 설명은 `drive.tools.ko.json`
- 쓰는 중 상태 (`doc/`): `DocDraft`(Yjs, 2MB, 덮어씀). 같이 쓰기 문서 `drive:<파일 id>`는 `DriveCollab`이 `CollabHub.registerDocs('drive')`로 연다. 열 때 · 저장할 때마다 `DriveQuery.assertOpenDoc`(관리자 · 살아 있는 문서 · 위 폴더도 살아 있음, 아니면 404). 판은 만들지 않는다
- 찾기 (2026-12-12): `DriveFindQuery`가 platform `FindQuery`에 종류 file로 등록한다 (살아 있는 파일의 이름 · 문서 마지막 버전의 글)
- 공유 링크 (`share/`, 2026-12-13): `FileShare`(버전 하나 · 기간 1 · 7 · 30일 · 끄기) · `FileShareService`(관리자만, requestId로 한 번) · `FileShareQuery`. 공개 주소 `/share/f/<토큰>`은 platform `ShareLink`(용도 `drive-share`)의 서명이라 저장하지 않는다. 열리는 조건(끄지 않음 · 기간 안 · 파일과 위 폴더가 살아 있음)은 `FileShareQuery.open`의 SQL 한 곳, 까닭은 밖에 알리지 않는다(404). 버전은 만든 때로 고정한다(원칙 7). 그림 · PDF · 영상은 미리 보기, HTML은 격리, 문서 · 글자 파일은 글로(`SharedFile`). AI 도구는 없다. 백업에 싣지 않는다
- 백업 (`archive/`): `DriveArchiveQuery`가 `drive/folders.json`(project_id 비움) · `files.json` · `file_revisions.json` · `drive/files/<sha256>`을 내고, `DriveRestore`가 되살린다(내용의 sha256 · 빠진 파일을 본다). `doc_drafts`는 싣지 않는다

## 내보내는 이벤트
- `drive.folder.changed` `{ folderId }` · `drive.file.changed` `{ fileId }` (화면이 다시 읽는다, 받는 모듈은 없다)

## 받는 이벤트
- `task.project.changed`(`projectId, name, archived`): 보관하지 않은 프로젝트면 그 프로젝트의 폴더를 갖춘다 (`ProjectFolderHandler`, F1 2026-12-12). task를 가져오지 않고 이벤트 칸만 읽는다. 두 번 와도 같다
- `task.output.filed` → `OutputMirrorHandler`, `workshop.item.filed` → `RoomMirrorHandler`: 프로젝트 파일로 비추기 (F2). 칸은 `MirrorInput`이 읽는다. 대화를 프로젝트로 열면 결과물 이벤트가 `task.project.changed`보다 먼저 처리될 수 있어, 결과물 · 작업 결과물 이벤트에 `projectName`(보관하지 않은 프로젝트)이 있으면 프로젝트 폴더를 먼저 갖춘다(`ensureProject`, 2026-12-13)
- `task.web_find.filed` → `FindMirrorHandler`: 찾기 문서를 프로젝트 폴더의 문서에 (원본 종류 `web_find`, 흐름의 첫 찾기 하나 = 파일 하나, 다음 차례가 끝나면 새 버전, 2026-12-12). 이벤트가 `task.project.changed`보다 먼저 처리될 수 있어 프로젝트 폴더를 먼저 갖춘다(`DriveFolderService.ensureProject`, 휴지통에 보낸 폴더는 다시 만들지 않는다)

## 써도 되는 모듈
platform (`BlobStore`, `ArchiveQuery`, `CollabHub`, `Notices`)

## 지켜야 할 것
- 관리 길(`api/drive*`)은 `assertOwner()`, 도구는 `AgentActor.require`. write 기기는 닿지 않는다
- 블롭 칸(`files.blob_hash` · `file_revisions.blob_hash`)은 `BlobStore.registerUse`에 등록한다: 쓰는 곳을 모르면 청소가 지운다
- 버전 표는 트리거가 UPDATE · DELETE를 막는다. 고치는 일은 새 줄로
