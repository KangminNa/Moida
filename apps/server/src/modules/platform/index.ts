// platform 모듈의 공개 API. 다른 모듈은 이 파일로만 platform을 쓴다.

export { ArchiveDownload, ArchiveQuery } from './archive/archive.query';
export { ArchiveFile } from './archive/archive-file';
export { ArchiveBlob, ArchivePart, ArchiveReport } from './archive/archive-part';
export { ArchiveRecord } from './archive/archive-record';
export { ArchiveRestoreService } from './archive/archive-restore.service';
export { type ArchiveRow, ArchiveTable } from './archive/archive-table';
export { ArchiveTableSet, type ArchiveTableSpec } from './archive/archive-table-set';
export { BackupDoneInput } from './backup/backup.input';
export { BackupService } from './backup/backup.service';
export {
  Actor,
  AgentActor,
  ApprovedActor,
  DeviceActor,
  MemberActor,
  OwnerActor,
  SettingActor,
  SystemActor,
  VisitorActor,
} from './base/actor';
export { AttemptLimiter } from './base/attempt-limiter';
export { ActionResult, BaseAction } from './base/base-action';
export { BaseDueJob } from './base/base-due-job';
export { BaseEntity } from './base/base-entity';
export { BaseGateway } from './base/base-gateway';
export { BaseHandler } from './base/base-handler';
export { BaseJob, type OwnCall } from './base/base-job';
export { BaseLogin, LoginIdentity } from './base/base-login';
export { BaseQuery } from './base/base-query';
export { BaseRepository } from './base/base-repository';
export { BaseRequest, type ColumnReaders, RequestFields, VersionInput } from './base/base-request';
export { BaseService, EntityService, type VersionTarget } from './base/base-service';
export { BaseTool, type ToolAnswer } from './base/base-tool';
export { Blob, BlobStore } from './base/blob-store';
export { type CollabDoor, CollabHub } from './base/collab-hub';
export { Database, type Row, type Sql } from './base/database';
export { EmailAddress } from './base/email-address';
export {
  Conflict,
  DomainError,
  ExternalFailure,
  Forbidden,
  Gone,
  InvalidRequest,
  NotFound,
  RuleViolation,
  StaleVersion,
  TooLarge,
  TooManyRequests,
  Unauthenticated,
  UnsupportedType,
} from './base/errors';
export { DomainEvent } from './base/event';
export { EventCatalog } from './base/event-catalog';
export { EventStream, type StreamEvent } from './base/event-stream';
export { FileSniff } from './base/file-sniff';
export { Idempotency } from './base/idempotency';
export { LegacyEnv } from './base/legacy-env';
export { McpEndpoint } from './base/mcp-endpoint';
export { Command, Operation, Read, Work } from './base/operation';
export { ChangeSignal, Outbox } from './base/outbox';
export { PasswordHasher } from './base/password-hasher';
export { SealedSecret, SecretBox } from './base/secret-box';
export { SecretRotation } from './base/secret-rotation';
export { Redaction, SensitivePolicy } from './base/sensitive-policy';
export { ShareLink } from './base/share-link';
export {
  type SocketChannel,
  SocketGate,
  type SocketLink,
  type UpgradeActors,
} from './base/socket-gate';
export * as TableColumns from './base/table-columns';
export { type ColumnRules, TableEntity, type TableRow, type Unchecked } from './base/table-entity';
export { type How, type RowOf, Rule, type Where } from './base/table-query';
export { type EntityStore, TableRepository } from './base/table-repository';
export { type ToolTextBody, ToolTexts } from './base/tool-texts';
export { ValueList } from './base/value-list';
export { WallClock, type WallTime } from './base/wall-clock';
export { ZipFile } from './base/zip-file';
export { ZipLimits, ZipReader } from './base/zip-reader';
export { type ZipPart, ZipStream } from './base/zip-stream';
export {
  type ApprovedCall,
  BaseCapability,
  type CapabilityEffect,
  type CapabilityTarget,
} from './capability/capability';
export { type CapabilityDoor, CapabilityGate } from './capability/capability-gate.policy';
export { CapabilityRegistry } from './capability/capability-registry';
export {
  type ArrivalAsk,
  type ArrivalDesk,
  type ArrivalNews,
  type ArrivalStanding,
  Arrivals,
  type ArrivalTurn,
} from './directory/arrivals';
export {
  ChatFollow,
  ChatFollows,
  type FollowAsk,
  type FollowNotice,
  type FollowOpinion,
  type FollowPlace,
  type FollowPush,
  type FollowPushAsk,
  type FollowPushDesk,
  type FollowReply,
  type FollowTurn,
  type FollowTurnDesk,
  type FollowTurnState,
  type FollowWork,
} from './directory/chat-follows';
export {
  type ChatTarget,
  ChatTargets,
  type TakenSources,
  type TaskHost,
} from './directory/chat-targets';
export { Credentials } from './directory/credentials';
export { HubDevices } from './directory/hub-devices';
export { type HubCheck, type HubFolder, HubFolders } from './directory/hub-folders';
export { HubRepos, type RepoShip } from './directory/hub-repos';
export {
  type PastOrigin,
  type PastSession,
  PastSessions,
  type PastTurn,
} from './directory/past-sessions';
export {
  type ProjectHere,
  type ProjectLinked,
  type ProjectOpened,
  ProjectRepos,
} from './directory/project-repos';
export { TeamNames, TeamPeople, type TeamPerson } from './directory/team-people';
export { FailedEventInput } from './failed-event/failed-event.input';
export { FailedEventQuery } from './failed-event/failed-event.query';
export { FailedEventService } from './failed-event/failed-event.service';
export type { FindInput } from './find/find.input';
export { FindQuery } from './find/find.query';
export type { FindHit } from './find/find.view';
export { Cookies } from './http/cookies';
export { CROSS_SITE_ENTRY, CrossSiteEntry } from './http/cross-site-entry';
export { CurrentActor } from './http/current-actor';
export { HostGate } from './http/host-gate';
export { HttpSetup } from './http/http-setup';
export type { HttpRequest, HttpResponse, HttpUpload } from './http/http-types';
export { openStream } from './http/open-stream';
export { type RequestLogSink, RequestTrace } from './http/request-trace';
export { SameSiteGuard } from './http/same-site.guard';
export { LibraryInput } from './library/library.input';
export { LibraryQuery } from './library/library.query';
export type { LibraryRow } from './library/library.view';
export { LibraryTrashService } from './library/library-trash.service';
export { type DeskUse, DeskUsePolicy } from './notice/desk-use.policy';
export { DeskUses } from './notice/desk-uses';
export { NoticeCatalog } from './notice/notice-catalog';
export { NoticeKind } from './notice/notice-kind';
export { NoticePushService } from './notice/notice-push.service';
export { type NoticeNew, Notices } from './notice/notices';
export { PlatformModule } from './platform.module';
export { PlatformTools } from './platform-tools';
export { BasePlugin } from './plugin/base-plugin';
export {
  LeasedWork,
  Leases,
} from './plugin/leases';
export { PackageService } from './plugin/package.service';
export { PackageTool } from './plugin/package.tool';
export { PackageCapability } from './plugin/package-capability';
export { PluginService } from './plugin/plugin.service';
export { PluginApprovals } from './plugin/plugin-approvals';
export type { PluginContext, PluginCredential, SiteOrigins } from './plugin/plugin-context';
export { LoginMethod } from './plugin/plugin-context';
export { PluginManifest } from './plugin/plugin-manifest';
export { PluginRegistry } from './plugin/plugin-registry';
export { type PluginSource, PluginSources } from './plugin/plugin-sources';
export { SecurityLog, type SecurityNew } from './security/security-log';
export { SettingCatalogView, SettingOneView, type SettingShape } from './setting/setting.view';
export { SettingChangeInput } from './setting/setting-change.input';
export { type SettingChangeLine, type SettingKind, SettingKinds } from './setting/setting-kinds';
export { SettingOutcome } from './setting/setting-outcome';
export { SourceTier, type SourceTierName } from './source/source-tier';
export { ChangeStream } from './stream/change-stream';
export { CoreWorkers } from './worker/core-workers';
export { OutboxWorker } from './worker/outbox-worker';
