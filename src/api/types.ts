/** 后端接口文档 v1.0.0-draft 对应的前端类型定义（节选常用模型） */

/**
 * 角色编码。UNIVERSITY 为接口沿用的历史编码，前端统一展示为“学校端”；
 * 学校端与 TEAM（球队端）是上下级关系，共用登录入口，按角色进入不同工作台并隔离数据。
 * 该编码只表示中小学学校端。
 */
export type RoleCode =
  | 'TEAM'
  | 'UNIVERSITY'
  | 'CITY'
  | 'PROVINCE_REVIEWER'
  | 'ATHLETE'
  | 'COACH'
  | 'ADMIN'
  | 'MATCH_RECORDER'

export type SubjectType = 'SCHOOL_TEAM' | 'UNIVERSITY' | 'CITY'

export type EnrollmentStatus =
  | 'DRAFT'
  | 'PENDING_CITY_REVIEW'
  | 'PENDING_PROVINCE_REVIEW'
  | 'APPROVED'
  | 'REJECTED'
  | 'WITHDRAWN'

export type MatchStatus = 'SCHEDULED' | 'LIVE' | 'FINISHED' | 'CANCELLED'
export type ContentType = 'NEWS' | 'POLICY' | 'HIGHLIGHT' | 'BEST_LINEUP'
export type RoundType = 'PRELIMINARY' | 'FINAL'
export type GroupCategory = 'PRIMARY' | 'MIDDLE' | 'HIGH'

export interface Envelope<T> {
  code: string
  message: string
  data: T
  requestId: string
}

export interface PageResult<T> {
  items: T[]
  page: number
  pageSize: number
  total: number
}

export interface ActionResult {
  success: boolean
  id?: string
  version?: number
}

export interface MenuItem {
  key: string
  title: string
  path: string
  permission?: string
  children?: MenuItem[]
}

export interface CurrentUser {
  accountId: string
  username: string
  displayName?: string
  roles: RoleCode[]
  orgId?: string
  orgName?: string
  personId?: string
  teamIds?: string[]
  permissions: string[]
  menus: MenuItem[]
}

export interface LoginResult {
  accessToken: string
  expiresIn: number
  accountId: string
  roles: RoleCode[]
}

export interface Account {
  id: string
  username: string
  displayName: string
  roles: RoleCode[]
  orgId: string
  orgName?: string
  teamIds?: string[]
  personId?: string
  enabled: boolean
  lastLoginAt?: string
  version: number
  createdAt?: string
  updatedAt?: string
}

export interface InviteBatchRow {
  rowNo: number
  realName: string
  maskedIdNumber?: string
  kind: 'ATHLETE' | 'COACH' | string
  orgCode: string
  status: 'OK' | 'FAILED' | string
  registrationToken?: string
  expiresAt?: string
  error?: string
  code?: string
  /** 逐行失败时的字段级原因，如 [{ field: 'idNumber', reason: '名单内重复' }] */
  fieldErrors?: Array<{ field?: string; reason?: string }>
}

export interface InviteBatchResult {
  total: number
  successCount: number
  failureCount: number
  rows: InviteBatchRow[]
}

export interface Organization {
  id: string
  parentId?: string
  name: string
  orgType: 'PROVINCE' | 'CITY' | 'SCHOOL' | 'UNIVERSITY' | 'TEAM'
  code: string
  enabled: boolean
  version: number
}

/* ---------------------------------------------------------------------------
 * 成员4 基础数据域（/base-data）：区划 / 学校 / 字典类型 / 字典项
 * 响应口径见成员4接口文档 §1.6；删除为「停用」语义（is_active=false），无独立 version 列。
 * ------------------------------------------------------------------------- */

/** 区划层级：1=省，2=市州，3=区县 */
export type RegionLevel = 1 | 2 | 3

export interface Region {
  id: string
  name: string
  code: string
  level: RegionLevel
  parentId?: string
  sortOrder: number
  isActive: boolean
  createdAt?: string
  updatedAt?: string
}

export interface School {
  id: string
  name: string
  /** 学校对应的组织节点 ID；转学申请选目标学校时提交该值（后端需在 school_out 返回）。 */
  orgId?: string
  code?: string
  /** 学校类别编码（字典项值）：PRIMARY/JUNIOR/SENIOR/NINE_YEAR/COMPLETE/MIDDLE_VOC 等 */
  schoolType: string
  regionId: string
  /** 合成输出：区划名称 */
  regionName?: string
  address?: string
  isActive: boolean
  createdAt?: string
  updatedAt?: string
}

/** 转学/升学申请状态：待目标学校确认 → 通过/驳回，本人可撤回。 */
export type TransferStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELED'

/** TRANSFER_IN 转入/调动；TRANSFER_OUT 离校待接收。 */
export type TransferRequestType = 'TRANSFER_IN' | 'TRANSFER_OUT'

/** 跨校迁移人员档案与账号的申请（同校升学不建申请，走「关联已有账号」）。 */
export interface TransferRequest {
  id: string
  personId: string
  personName?: string
  /** 人员身份：运动员/教练员，用于转入申请列表区分。 */
  personKinds?: string[]
  requestType?: TransferRequestType
  maskedIdNumber?: string
  fromSchoolOrgId?: string
  fromSchoolName?: string
  toSchoolOrgId?: string
  toSchoolName?: string
  reason: string
  status: TransferStatus
  reviewRemark?: string
  /** 按身份提示需核对的材料：学籍/录取、教练证书/聘用证明。 */
  materialHint?: string
  createdAt?: string
  reviewedAt?: string
  version: number
}

/** 档案更正申请状态：本人提交 → 审核通过/驳回。 */
export type CorrectionStatus = 'PENDING' | 'APPROVED' | 'REJECTED'

export type CorrectionField = 'ID_NUMBER' | 'REAL_NAME' | 'EDUCATION' | 'PHONE'

/** 档案更正申请：姓名、学历、手机号、身份证号等字段本人不能直接改，走申请 + 审核生效。 */
export interface CorrectionRequest {
  id: string
  personId: string
  personName?: string
  /** 更正字段：身份证号 / 姓名 / 学历 / 手机号。 */
  field: CorrectionField
  /** 更正前的值（证件号、手机号为掩码）。 */
  oldValue?: string | null
  /** 新值脱敏展示；姓名、学历为明文，未审核通过前不回显完整证件号/手机号。 */
  newValueMasked?: string
  reason: string
  status: CorrectionStatus
  reviewRemark?: string
  createdAt?: string
  reviewedAt?: string
  version: number
}

export interface CorrectionApplyPayload {
  field: CorrectionField
  newIdNumber?: string
  newName?: string
  education?: string
  phone?: string
  phoneCode?: string
  reason: string
}

export interface PersonChangeEntry {
  field: string
  old?: string | null
  new?: string | null
}

export interface PersonChangeLog {
  id: string
  personId: string
  changeType: string
  fieldChanges: PersonChangeEntry[]
  reason?: string
  createdAt?: string
}

export interface DictType {
  id: string
  code: string
  name: string
  remark?: string
  createdAt?: string
  updatedAt?: string
}

export interface DictItem {
  id: string
  typeId: string
  /** 合成输出：字典类型编码 */
  typeCode: string
  value: string
  label: string
  sortOrder: number
  isActive: boolean
  extJson?: Record<string, unknown>
  createdAt?: string
  updatedAt?: string
}

export interface DictionaryItem {
  id: string
  dictType: string
  value: string
  label: string
  sortOrder?: number
  enabled: boolean
  version: number
}

export interface AuditLog {
  id: string
  logType?: 'OPERATION' | 'LOGIN' | 'ENROLLMENT'
  operatorAccountId?: string
  operatorName?: string
  action?: string
  objectType?: string
  objectId?: string
  summary?: string
  outcome?: 'SUCCESS' | 'FAILURE'
  version: number
  createdAt?: string
}

export interface Message {
  id: string
  title: string
  body?: string
  businessType?: string
  businessId?: string
  read: boolean
  readAt?: string
  version: number
  createdAt?: string
}

export type PersonKind = 'ATHLETE' | 'COACH'

export interface Person {
  id: string
  kinds: PersonKind[]
  realName: string
  maskedIdNumber?: string
  maskedPhone?: string
  maskedStudentNumber?: string
  gender?: 'MALE' | 'FEMALE' | 'UNSPECIFIED'
  birthDate?: string
  schoolOrgId?: string
  schoolName?: string
  teamName?: string
  avatarFileId?: string
  avatarUrl?: string
  education?: string
  coachCategory?: string
  reviewStatus?: 'DRAFT' | 'PENDING' | 'APPROVED' | 'REJECTED'
  /** 当前账号是否可审核该档案（后端按权限点、PENDING、防自审计算）。 */
  canReview?: boolean
  version: number
  createdAt?: string
}

export interface Material {
  id: string
  ownerType: 'PERSON' | 'TEAM'
  ownerId: string
  ownerName?: string
  materialType: string
  materialLabel: string
  title: string
  description?: string
  fileIds?: string[]
  fileName?: string
  reviewStatus: 'PENDING' | 'APPROVED' | 'REJECTED'
  reviewReason?: string
  version: number
  createdAt?: string
}

export interface Team {
  id: string
  /** 后端球队编号（T+年份+8位id）；TEAM 组织节点 code 即该值。 */
  teamNo?: string
  name: string
  shortName?: string
  orgId?: string
  cityOrgId?: string
  cityName?: string
  category?: GroupCategory
  schoolName?: string
  /** 分校/校区名称；同一学校（orgId）下的校区共享学校名额。 */
  campusName?: string
  gender?: 'MALE' | 'FEMALE' | 'MIXED'
  coachName?: string
  intro?: string
  flagUrl?: string
  emblemUrl?: string
  groupPhotoUrl?: string
  /** 后端只回传文件 ID，展示地址需经 fileApi.signedUrl 换取。 */
  flagFileId?: string
  emblemFileId?: string
  groupPhotoFileId?: string
  memberCount?: number
  status?: 'PENDING' | 'APPROVED'
  version: number
  createdAt?: string
}

export interface TeamMember {
  id: string
  teamId: string
  athleteId: string
  athleteName: string
  maskedIdNumber?: string
  jerseyNumber?: number
  position?: string
  avatarFileId?: string
  photoUrl?: string
  effectiveFrom?: string
  /** 后端 member_out 不输出 effectiveTo（无冻结列），保留仅为兼容旧 mock。 */
  effectiveTo?: string
  active?: boolean
  /** 后端冻结枚举：CURRENT=现役，EXITED=已离队（不是审核状态）。 */
  status: 'CURRENT' | 'EXITED'
  version: number
}

export type CoachCategory = 'HEAD_COACH' | 'ASSISTANT_COACH' | 'MANAGER' | 'OTHER'

export interface TeamCoach {
  id: string
  teamId: string
  coachId: string
  coachName: string
  category: CoachCategory
  effectiveFrom?: string
  effectiveTo?: string
  maskedPhone?: string
  reviewStatus: 'PENDING' | 'APPROVED' | 'REJECTED'
  version: number
}

export interface MyAffiliation {
  id: string
  personId: string
  teamId: string
  teamName: string
  relation: string
  startDate?: string
  endDate?: string
  current: boolean
  verifyStatus: 'UNVERIFIED' | 'VERIFIED' | 'REJECTED'
  version: number
}

export interface Event {
  id: string
  name: string
  season: string
  eventCategory?: string
  /** 后端标准类别中文名；前端字典落后时优先展示该字段。 */
  eventCategoryLabel?: string
  registrationOpensAt: string
  registrationClosesAt: string
  status: 'DRAFT' | 'REGISTRATION_OPEN' | 'REGISTRATION_CLOSED' | 'RUNNING' | 'FINISHED'
  /** 赛季当前阶段：NOT_STARTED/REGISTRATION/COMPETITION/FINISHED */
  currentPhase?: 'NOT_STARTED' | 'REGISTRATION' | 'COMPETITION' | 'FINISHED'
  phaseStartedAt?: string | null
  phaseEndsAt?: string | null
  /** 阶段进度百分比（0-100），由后端计算 */
  progressPercent?: number
  description?: string
  groupCount?: number
  teamCount?: number
  version: number
}

export interface EventGroup {
  id: string
  eventId: string
  name: string
  category: GroupCategory
  gender: 'MALE' | 'FEMALE' | 'MIXED'
  quota?: number
  /** 每所学校在该组别最多可报的球队数；0 表示不限，缺省按 1 处理。 */
  schoolQuota?: number
  minAge?: number
  maxAge?: number
  maxPlayers: number
  requiredMaterialTypes: string[]
  teamCount?: number
  /** 接口动态返回：该组别已占用名额的报名数。 */
  totalUsed?: number
  /** 接口动态返回：当前学校在该组别已占用的名额数。 */
  schoolUsed?: number
  version: number
}

export interface Enrollment {
  id: string
  eventId: string
  eventName: string
  groupId: string
  groupName: string
  teamId: string
  teamName: string
  subjectType: SubjectType
  /** 报送学校（与球队 orgId 一致）。 */
  schoolOrgId?: string
  schoolName?: string
  campusName?: string
  cityOrgId?: string
  cityName?: string
  status: EnrollmentStatus
  /** 遴选档案聚合时补充：由赛事组别 category 派生，供跳转评分。 */
  groupType?: SelectionGroupType
  groupTypeLabel?: string
  submissionNo: number
  contactName: string
  maskedContactPhone?: string
  /** 创建者账号 id：学校端编辑/提交仅创建者可操作（与后端 scope 同口径）。 */
  createdBy?: string
  remarks?: string
  editable: boolean
  snapshotId?: string
  /** 列表接口不返回人数；详情可由 players 长度补出。 */
  playerCount?: number
  version: number
  createdAt?: string
  updatedAt?: string
  latestReviewReason?: string
}

export interface RosterItem {
  id: string
  athleteId: string
  athleteName: string
  maskedIdNumber?: string
  jerseyNumber?: number
  position?: string
  photoFileId?: string
  photoUrl?: string
  gender?: 'MALE' | 'FEMALE' | 'UNSPECIFIED'
  schoolName?: string
  /** E-2 名单资格：QUALIFIED/DISQUALIFIED/EXCLUDED/PENDING_VERIFICATION */
  qualificationStatus?: 'QUALIFIED' | 'DISQUALIFIED' | 'EXCLUDED' | 'PENDING_VERIFICATION'
  qualificationReason?: string
  confirmedAt?: string | null
  confirmedBy?: string
  version: number
}

export interface EnrollmentAttachment {
  id: string
  materialType: 'STAMPED_FORM' | 'STUDENT_STATUS'
  fileId: string
  fileName: string
  athleteId?: string
  athleteName?: string
  version: number
}

export interface ReviewRecord {
  id: string
  enrollmentId: string
  submissionNo?: number
  stage?: 'CITY' | 'PROVINCE' | 'SUBMISSION'
  action?: 'SUBMIT' | 'APPROVE' | 'REJECT' | 'RETURN_FOR_CORRECTION' | 'WITHDRAW'
  fromStatus?: EnrollmentStatus
  toStatus?: EnrollmentStatus
  reason?: string
  operatorAccountId?: string
  operatorName?: string
  createdAt?: string
}

export interface PrecheckIssue {
  code: string
  field?: string
  athleteId?: string
  athleteName?: string
  message: string
  severity: 'ERROR' | 'WARNING'
}

export interface PrecheckResult {
  passed: boolean
  checkedVersion: number
  issues: PrecheckIssue[]
}

export interface Match {
  id: string
  eventId: string
  eventName?: string
  groupId: string
  groupName?: string
  homeTeamId: string
  awayTeamId: string
  homeTeamName?: string
  awayTeamName?: string
  kickoffAt: string
  venue?: string
  stage?: string
  status: MatchStatus
  homeScore?: number
  awayScore?: number
  published: boolean
  resultPublished: boolean
  scoreRevision: number
  referees?: { name: string; role: string; level?: string }[]
  version: number
}

export interface MatchEvent {
  id: string
  matchId: string
  eventType: 'GOAL' | 'PENALTY' | 'SUBSTITUTION'
  minute?: number
  stoppageMinute?: number
  teamId?: string
  teamName?: string
  scorerAthleteId?: string
  scorerName?: string
  ownGoal?: boolean
  athleteId?: string
  athleteName?: string
  penaltyType?: 'YELLOW_CARD' | 'RED_CARD' | 'PENALTY_KICK' | 'OTHER'
  reason?: string
  outAthleteId?: string
  inAthleteId?: string
  outAthleteName?: string
  inAthleteName?: string
  note?: string
  version: number
  createdAt?: string
}

/** 记录台球员选择项：后端只返回姓名/球衣号/档案 ID，不含证件信息。 */
export interface MatchRoster {
  teamId: string
  athleteId: string
  athleteName: string
  jerseyNumber?: number | null
  position?: string
  status: 'CURRENT' | 'EXITED'
}

export interface LivePost {
  id: string
  matchId: string
  text: string
  imageFileIds?: string[]
  imageUrls?: string[]
  minute?: number
  cursor?: number
  version: number
  createdAt?: string
}

export interface LiveLink {
  id: string
  matchId: string
  title: string
  url: string
  enabled: boolean
  version: number
}

export interface MatchDocument {
  id: string
  matchId: string
  documentType: 'SIGN_IN' | 'SIGNED_RECORD' | 'REFEREE_REPORT'
  fileId?: string
  fileName: string
  version: number
  createdAt?: string
}

export interface MatchResult {
  matchId: string
  resultType: 'NORMAL' | 'FORFEIT' | 'ADMIN_CORRECTION'
  homeScore: number
  awayScore: number
  reason?: string
  published: boolean
  sourceScoreRevision: number
  version: number
}

export interface GoalRankingRow {
  rank: number
  athleteId: string
  athleteName: string
  teamId: string
  teamName: string
  goals: number
}

export interface Content {
  id: string
  contentType: ContentType
  title: string
  summary?: string
  bodyHtml: string
  coverUrl?: string
  coverFileId?: string
  eventId?: string
  groupId?: string
  policyDocumentNo?: string
  policyEffectiveFrom?: string
  policyEffectiveTo?: string
  pinned?: boolean
  status: 'DRAFT' | 'PUBLISHED' | 'OFFLINE'
  publishedAt?: string
  revision: number
  author?: string
  viewCount?: number
  version: number
  createdAt?: string
}

export interface PortalResource {
  id: string
  resourceType: 'CAROUSEL' | 'NEWS_LINK_IMAGE' | 'PARTNER'
  title: string
  description?: string
  imageUrl?: string
  imageFileId?: string
  videoUrl?: string
  targetContentId?: string
  targetUrl?: string
  sortOrder?: number
  enabled: boolean
  version: number
}

export interface Publication {
  id: string
  targetType: 'ATHLETE' | 'COACH' | 'ENROLLMENT'
  targetId: string
  targetName?: string
  teamName?: string
  eventId?: string
  groupId?: string
  groupName?: string
  cityOrgId?: string
  cityName?: string
  active: boolean
  publishedAt?: string
  cancelledAt?: string
  version: number
}

export interface PublicCard {
  publicationId: string
  targetType: 'ATHLETE' | 'COACH' | 'ENROLLMENT'
  displayName: string
  teamName?: string
  cityName?: string
  groupName?: string
  publicPhotoUrl?: string
}

export interface ScoreDimension {
  key: string
  label: string
  maxScore: number
  weight: number
}

export interface SelectionRule {
  id: string
  eventId: string
  eventName?: string
  groupId: string
  groupName?: string
  round: RoundType
  dimensions: ScoreDimension[]
  topN: number
  tiePolicy: 'KEEP_TIES'
  confirmed: boolean
  version: number
}

export interface DimensionScore {
  key: string
  label?: string
  value: number
  maxScore?: number
}

export interface SelectionScore {
  id: string
  ruleId: string
  athleteId: string
  athleteName: string
  teamName?: string
  groupName?: string
  round: RoundType
  dimensionScores: DimensionScore[]
  remark?: string
  totalScore?: number
  scoreRevision?: number
  operatorName?: string
  version: number
  createdAt?: string
}

export interface SelectionSummaryRow {
  athleteId: string
  athleteName: string
  teamId?: string
  teamName?: string
  totalScore: number
  rank: number
}

export interface SelectionSummary {
  ruleId: string
  round: RoundType
  scoreRevision: number
  rows: SelectionSummaryRow[]
}

export interface SelectionResult {
  id: string
  eventId: string
  eventName?: string
  groupId: string
  groupName?: string
  round: RoundType
  ruleId: string
  sourceScoreRevision: number
  stale: boolean
  rows: SelectionSummaryRow[]
  version: number
  createdAt?: string
}

export interface IdentityCheck {
  id: string
  matchId: string
  enrollmentId: string
  athleteId: string
  mode: 'FACE_COMPARE' | 'MANUAL'
  machineStatus: 'NOT_RUN' | 'MATCH' | 'MISMATCH' | 'UNAVAILABLE'
  machineVerified: boolean
  /** 机器比对 cosine 距离，仅 FACE_COMPARE 成功出距离时有值 */
  machineDistance?: number | null
  /** 机器侧结论说明（防翻拍拦截、不可用原因等） */
  machineReason?: string
  manualStatus: 'NOT_REVIEWED' | 'PENDING' | 'CONFIRMED' | 'REJECTED'
  manualReason?: string
  reviewerAccountId?: string
  reviewedAt?: string
  version: number
  createdAt?: string
  updatedAt?: string
  /** 展示字段：后端投影只返回 ID，以下字段由页面用比赛/报名/账号接口补全。 */
  athleteName?: string
  teamName?: string
  groupName?: string
  matchLabel?: string
  /** 现场照片文件 ID；页面用受控下载接口换取 object URL。 */
  capturedPhotoFileId?: string
  capturedPhotoUrl?: string
  reviewerName?: string
}

export interface PublicContent {
  id: string
  contentType: ContentType
  title: string
  summary?: string
  bodyHtml: string
  publicCoverUrl?: string
  eventId?: string
  groupId?: string
  publishedAt?: string
  revision: number
}

/** 门户公开赛事投影：不含 version/groupCount/teamCount 等内部字段。 */
export interface PublicEvent {
  id: string
  name: string
  season: string
  eventCategory?: string
  eventCategoryLabel?: string
  status: Event['status']
  registrationOpensAt: string
  registrationClosesAt: string
  description?: string
}

export interface PublicMatch {
  id: string
  eventId: string
  eventName?: string
  groupId: string
  groupName?: string
  /** 新后端公开接口返回主客队 ID；旧后端可能缺失，页面需按名称兜底。 */
  homeTeamId?: string
  awayTeamId?: string
  homeTeamName?: string
  awayTeamName?: string
  /** 球队所属市州/学校：新后端公开接口返回，用于门户按地区筛选。 */
  homeTeamCity?: string
  awayTeamCity?: string
  homeTeamSchool?: string
  awayTeamSchool?: string
  kickoffAt?: string
  venue?: string
  /** 比赛阶段（如“半决赛”），公开接口返回时展示。 */
  stage?: string
  status: MatchStatus
  homeScore: number
  awayScore: number
  scoreRevision?: number
}

/** 公开比赛详情：逐场事件与裁判为可选能力，后端未提供时页面需降级展示。 */
export interface PublicMatchDetail extends PublicMatch {
  events?: MatchEvent[]
  referees?: Match['referees']
}

export interface PublicResource {
  id: string
  resourceType: 'CAROUSEL' | 'NEWS_LINK_IMAGE' | 'PARTNER'
  title: string
  description?: string
  imageUrl?: string
  videoUrl?: string
  targetContentId?: string
  targetUrl?: string
  sortOrder?: number
}

export interface PublicLivePost {
  id: string
  text: string
  imageUrls?: string[]
  minute?: number
  updatedAt?: string
}

export interface PublicLiveFeed {
  feedRevision: number
  items: PublicLivePost[]
  deletedIds: string[]
  resetRequired: boolean
}

export interface PolicyCitation {
  contentId: string
  title: string
  revision: number
  excerpt: string
  publicUrl: string
}

export interface PolicyAnswer {
  status: 'ANSWERED' | 'NO_EVIDENCE' | 'UNAVAILABLE' | 'DISABLED'
  answer: string
  /** GENERAL 表示日常/操作类答复，未引用政策原文；缺省时按政策答复渲染。 */
  answerMode?: 'GENERAL' | string
  /** 日常答复的免责说明，仅在 answerMode=GENERAL 时展示。 */
  notice?: string
  citations: PolicyCitation[]
  fallbackPolicies: PolicyCitation[]
  aiGenerated: boolean
  requestId: string
}

export interface FileRecord {
  id: string
  ownerType: string
  ownerId: string
  category?: string
  originalName: string
  contentType?: string
  sizeBytes: number
  private: boolean
  url?: string
  version: number
}

export interface ImportError {
  rowNumber?: number
  field?: string
  code: string
  message: string
  fileName?: string
}

export interface ImportReport {
  batchId: string
  mode: 'VALIDATE_ONLY' | 'APPLY_VALID_ROWS' | 'PHOTO_IMPORT'
  total: number
  successCount: number
  failureCount: number
  enrollmentVersion: number
  errors: ImportError[]
}

export interface StatRow {
  key: string
  label: string
  teamCount: number
  athleteCount: number
  /** 去重后的报名单数量；同队报多个组别时 teamCount 与 enrollmentCount 不同。 */
  enrollmentCount?: number
  pendingCount?: number
  approvedCount?: number
  rejectedCount?: number
  /** 报名列表未返回球员人数时置 true，页面以“—”展示，避免把未知当 0。 */
  athleteCountUnavailable?: boolean
}

/** 后端 /statistics/standings 原始行，字段名与内部 StandingRow 不同。 */
export interface OfficialStandingRow {
  rank: number
  teamId: string
  teamName: string
  played: number
  wins: number
  draws: number
  losses: number
  goalsFor: number
  goalsAgainst: number
  goalDiff: number
  points: number
}

/** 本人参赛数据：按（赛事、球队）聚合的场次与进球/红黄牌计数。 */
export interface MyCompetitionStat {
  eventId: string
  eventName: string
  teamId: string
  teamName: string
  groupIds: string[]
  appearances: number
  goals: number
  yellowCards: number
  redCards: number
}

/** 官方名次（公开接口只返回已发布数据）。 */
export interface PublicRanking {
  id: string
  eventId: string
  groupId: string
  teamId: string
  teamName?: string
  finalRank: number
  medal?: string
  remark?: string
}

/** 官方奖项（公开接口只返回已发布数据）。 */
export interface PublicAward {
  id: string
  eventId: string
  groupId?: string
  awardType: string
  athleteId?: string
  athleteName?: string
  teamId?: string
  teamName?: string
  value?: string
  remark?: string
}

export interface OptionItem {
  value: string
  label: string
}

/* ---------------------------------------------------------------------------
 * 成员6 遴选评分与报名公示（/api/selection）
 * ------------------------------------------------------------------------- */

export type SelectionGroupType = 'PRIMARY' | 'MIDDLE' | 'HIGH'
export type SelectionRound = 'INITIAL' | 'FINAL'
export type PublicityType = 'ATHLETE' | 'COACH' | 'TEAM'
export type PublicityStatus = 'PUBLISHED' | 'CANCELLED'

export interface TemplateDimension {
  id?: string
  code: string
  name: string
  weight: number
  maxScore: number
  sortNo?: number
}

export interface SelectionTemplate {
  id: string
  name: string
  groupType: SelectionGroupType
  groupTypeLabel?: string
  round: SelectionRound
  roundLabel?: string
  status: number
  dimensions: TemplateDimension[]
  createdBy?: string
  createdAt?: string
  updatedAt?: string
}

export interface ScoreDimensionValue {
  id?: string
  code: string
  name: string
  weight: number
  maxScore: number
  score: number
  sortNo?: number
}

export interface SelectionScoreRecord {
  id: string
  eventId: string
  groupType: SelectionGroupType
  groupTypeLabel?: string
  round: SelectionRound
  roundLabel?: string
  templateId: string
  candidateId: string
  candidateName: string
  teamName?: string
  position?: string
  totalScore: number
  version: number
  createdBy?: string
  createdAt?: string
  updatedAt?: string
  items: ScoreDimensionValue[]
  rankNo?: number
}

export interface SelectionResultItem {
  rankNo: number
  candidateId: string
  candidateName: string
  teamName?: string
  position?: string
  initialScore?: number
  finalScore?: number
  compositeScore: number
  detail?: Record<string, unknown>
}

export interface SelectionResultBatch {
  id: string
  eventId: string
  groupType: SelectionGroupType
  groupTypeLabel?: string
  resultRound: SelectionRound
  resultRoundLabel?: string
  quota: number
  initialWeight: number
  finalWeight: number
  formulaSnapshot?: string
  versionNo: number
  active: boolean
  stale: boolean
  generatedBy?: string
  generatedAt?: string
  items: SelectionResultItem[]
  itemCount?: number
}

export interface PublicityRecord {
  id: string
  eventId: string
  groupType?: SelectionGroupType
  groupTypeLabel?: string
  city?: string
  publicityType: PublicityType
  publicityTypeLabel?: string
  name: string
  teamName?: string
  schoolName?: string
  idCardMasked?: string
  fields?: Record<string, unknown>
  status: PublicityStatus
  statusLabel?: string
  publishedAt?: string
  sourceId?: string
  publishedBy?: string
  cancelledBy?: string
  cancelledAt?: string
  cancelReason?: string
  createdAt?: string
  updatedAt?: string
}
