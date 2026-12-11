/**
 * API 契约类型 — 消费者投影
 * 基于 Contracts OpenAPI (pinned revision 0ceffb9, M-03 final)
 *
 * scripts/generate-contracts.mjs --check 验证同步状态。
 * 手工业务扩展见 types/post-contract.ts、profile-contract.ts、notification-contract.ts。
 *
 * M-03: 退役 Swagger envelope。RFC 7807 ProblemDetails 是唯一错误格式。
 */

export interface ProblemDetails { type: string; title: string; status: number; detail?: string; traceId?: string; errors?: ValidationProblem[] }
export interface ValidationProblem { in: string; pointer: string; code: string; detail: string }
export interface CountValue { count: number }
export interface LikeValue { liked: boolean }

export interface LoginRequest { code: string }
export interface LoginVO { token: string; userInfo: UserInfoDTO }
export interface UserInfoDTO { id: string; nickname: string; avatarUrl: string; role: number }
export interface UserSimpleBO { id: string; nickname: string; avatarUrl: string }
export interface UserProfileVO { id: string; nickname: string; avatarUrl: string; backgroundUrl: string; bio: string; gender: number; role: number; roleDesc: string; status: number; statusDesc: string; banned: boolean; muted: boolean; capabilities: unknown[]; createdAt: string }
export interface UserPublicProfileVO { id: string; nickname: string; avatarUrl: string; backgroundUrl: string; bio: string; gender: number; createdAt: string }
export interface UserProfileUpdateRequest { nickname?: string; avatarUrl?: string; avatarObjectKey?: string; backgroundUrl?: string; backgroundObjectKey?: string; bio?: string; gender?: number }
export interface UserAgreementStatusVO { agreed: boolean; version: string; agreedAt: string }
export interface UserAgreementRequest { version: string }
export interface UserSettingVO { notifyComment: boolean; notifyReply: boolean; notifyLike: boolean; notifyActivityRemind: boolean; notifyExamRemind: boolean; notifySystem: boolean; notifyAuditResult: boolean }
export interface UserSettingUpdateRequest { notifyComment?: boolean; notifyReply?: boolean; notifyLike?: boolean; notifyActivityRemind?: boolean; notifyExamRemind?: boolean; notifySystem?: boolean; notifyAuditResult?: boolean }

export interface ActivityCreateRequest { startPrecision?: number; endPrecision?: number; registrationEndPrecision?: number; registrationEnd?: string | null; timeDescription?: string; sections?: EventSectionRequest[]; actions?: EventActionRequest[]; title: string; content: string; location: string; category: number; organizer: string; audienceScope: number; contactInfo: string; joinMethod: string; qrcodeUrl: string; startTime: string | null; endTime: string | null; enrollDeadline: string | null; maxParticipants: number | null; attachmentItems: AttachmentItemRequest[]; timelineItems: TimelineItemRequest[] }
export interface ActivityUpdateRequest { id: string; title: string; content: string; location: string; category: number; organizer: string; audienceScope: number; contactInfo: string; joinMethod: string; qrcodeUrl: string; startTime: string; endTime: string; enrollDeadline: string; maxParticipants: number; attachmentItems: unknown[]; timelineItems: unknown[] }
export interface EventInformationFields { registrationEnd?: string | null; registrationStart?: string | null; registrationStartPrecision?: number; startPrecision?: number; endPrecision?: number; registrationEndPrecision?: number; timeDescription?: string | null; registrationMode?: number; registrationStatus?: string; activityPhase?: string; capacity?: number | null; capacityUnit?: number | null; coverAttachmentId?: string | null; audienceSummary?: string | null; sections?: { sectionType: string; title: string; content: string }[]; actions?: { actionType: number; label: string; description?: string | null; targetValue?: string | null; attachmentId?: string | null; isRequired: boolean }[] }
export interface ActivityListVO extends EventInformationFields { id: string; title: string; location: string; status: number; category: number; organizer: string; maxParticipants: number | null; audienceScope: number; enrollDeadline: string; publishedAt: string }
export interface ActivityListBO extends EventInformationFields { id: string; title: string; location: string; status: number; category: number; organizer: string; maxParticipants: number | null; audienceScope: number; enrollDeadline: string; publishedAt: string }
export interface ActivityDetailVO extends EventInformationFields { id: string; userId: string; title: string; content: string; location: string; status: number; category: number; organizer: string; audienceScope: number; contactInfo: string; joinMethod: string; qrcodeUrl: string; startTime: string; endTime: string; enrollDeadline: string; maxParticipants: number | null; commentCount: number; likeCount: number; viewCount: number; publishedAt: string; author: UserSimpleBO; attachmentItems: MediaAttachmentBO[]; timelineItems: TimelineItemDTO[]; liked: boolean; enrolled: boolean }
export interface ActivityUploadBO { taskId: string }

export interface ExamCreateRequest { title: string; category: number; content: string; registrationStart: string; registrationEnd: string; examDate: string; examDateEnd: string; officialUrl: string; attachmentItems: unknown[]; timelineItems: unknown[] }
export interface ExamUpdateRequest { id: string; title: string; category: number; content: string; registrationStart: string; registrationEnd: string; examDate: string; examDateEnd: string; officialUrl: string; mediaList: unknown[]; timelineList: unknown[] }
export interface ExamSimpleVO { id: string; title: string; examDate: string }
export interface ExamVO extends EventInformationFields { id: string; title: string; category: number; content: string | null; summary: string | null; editionLabel: string | null; eventType: number; publishStatus: number; startTime: string | null; endTime: string | null; organizer: string | null; location: string | null; audienceScope: number | null; contactName: string | null; contactPhone: string | null; participantMode: number; officialUrl: string | null; attachmentItems: MediaAttachmentBO[] | null; timelineItems: (Omit<TimelineItemDTO, 'startTime' | 'endTime'> & { startTime: string | null; endTime: string | null })[] | null }
export interface ExamDetailVO extends ExamVO { subscribed: boolean; liked: boolean }
export interface HomePublicMatterRemindersDTO { evaluatedAt: string; source: 'SUBSCRIPTIONS' | 'DEFAULT'; items: PublicMatterReminderDTO[] }
export interface PublicMatterReminderDTO { publicMatterId: string; name: string; nodeName: string; reminderAt: string }

export interface PostCreateRequest { title?: string | null; content: string; attachmentItems?: AttachmentItemRequest[] | null; postType?: string; categoryId?: string | null; topicIds?: string[] }
export interface PostListBO { id: string; title: string; content: string; likeCount: number; commentCount: number; viewCount: number; publishedAt: string; author: UserSimpleBO; attachments: MediaAttachmentSimpleBO[]; liked: boolean }
export interface PostDetailVO { id: string; title: string; content: string; likeCount: number; commentCount: number; viewCount: number; publishedAt: string; author: UserSimpleBO; attachments: MediaAttachmentSimpleBO[]; liked: boolean }

export interface CommentCreateRequest { targetType: string; targetId: string; parentId?: string | null; replyToUid?: string | null; content: string; imageUrl?: string; imageObjectKey?: string }
export interface CommentVO { id: string; content: string; imageUrl: string; likeCount: number; replyCount: number; createdAt: string; author: UserSimpleBO; previewReplies: ReplyVO[]; liked: boolean }
export interface ReplyVO { id: string; parentId: string; content: string; likeCount: number; createdAt: string; author: UserSimpleBO; replyToUser: UserSimpleBO; liked: boolean }

export interface TimelineItemRequest { startPrecision?: number; endPrecision?: number; label: string; description: string; startTime: string | null; endTime: string | null; sortOrder: number }
export interface TimelineUpdateRequest { id: string; label: string; description: string; startTime: string; endTime: string; sortOrder: number }
export interface TimelineVO { id: string; targetType: string; targetId: string; label: string; description: string; startTime: string; endTime: string; sortOrder: number }
export interface TimelineItemDTO { id?: string; startPrecision?: number; endPrecision?: number; timeDescription?: string; location?: string; label: string; description: string; startTime: string; endTime: string; sortOrder: number }

export interface InteractLikeRequest { targetType: string; targetId: string }
export interface InteractShareRequest { targetType: string; targetId: string; platform: number }
export interface InteractViewRequest { targetType: string; targetId: string }
export interface LikeCountVO { count: number }
export interface LikeStatusVO { liked: boolean }
export interface ShareCountVO { count: number }
export interface ViewCountVO { count: number }

export type NotificationCategory = 'ACTIVITY' | 'PUBLIC_EVENT' | 'COMMENT' | 'REPLY' | 'LIKE' | 'AUDIT_RESULT' | 'SYSTEM' | 'LEARNING_TASK' | 'POINTS';
export type NotificationChannel = 'IN_APP' | 'WECHAT_MINI_PROGRAM' | 'WECHAT_OFFICIAL_ACCOUNT';
export interface NotificationPreferenceItem { category: string; channel: string; enabled: boolean; source: string }
export interface NotificationPreferences { defaultVersion: string; items: NotificationPreferenceItem[] }
export interface UpdateNotificationPreferences { changes: { category: NotificationCategory; channel: NotificationChannel; enabled: boolean | null }[] }
export interface NotificationChannelCapabilityItem { category: string; notificationType: string; channel: string; available: boolean; permission: string; unavailableReasons: string[] }
export interface NotificationChannelCapabilities { evaluatedAt: string; items: NotificationChannelCapabilityItem[] }
export interface NotificationSubscriptionOption { templateId: string; title: string; subscriptionKind: 'ONE_TIME' | 'LONG_TERM'; categories: string[]; notificationTypes: string[] }
export type NotificationSubscriptionSceneCode = 'POST_PUBLISH' | 'MENTOR_QUESTION_PUBLISH' | 'COMMENT_PUBLISH' | 'MENTOR_ANSWER_PUBLISH' | 'ACTIVITY_FOLLOW' | 'PUBLIC_EVENT_FOLLOW' | 'ACTIVITY_REGISTER' | 'LEARNING_SUBMIT' | 'POINTS_APPLY';
export interface NotificationSubscriptionOptions { sceneCode?: NotificationSubscriptionSceneCode; resourceId?: string; evaluatedAt: string; configurationRevision: string; maxTemplatesPerRequest: number; items: NotificationSubscriptionOption[] }

export interface MediaUploadCredentialRequest { targetType: string; fileNames: string[] }
export interface CosUploadCredentialDTO { bucket: string; region: string; objectKeys: string[]; uploadUrl?: string; fileUrl?: string; expireAt?: string; tmpSecretId?: string; tmpSecretKey?: string; sessionToken?: string; expiredTime?: number; customDomain?: string }
export interface MediaAttachmentBO { id: string; type: string; objectKey?: string; url: string; originalName: string; sortOrder: number }
export interface MediaAttachmentSimpleBO { id: string; targetId: string; url: string; sortOrder: number }
export interface AttachmentItemRequest { type: string; objectKey?: string; url: string; originalName: string; sortOrder: number }

export interface ReportCreateRequest { targetType: string; targetId: string; reason: string; mark: string }

export interface SearchQuery { keyword: string; lastId?: string; pageSize?: number }
export interface LegacyPageQuery { page?: number; pageSize?: number }
export interface LegacySearchQuery extends LegacyPageQuery { keyword: string }
export interface PostPageQuery { lastId?: string; pageSize?: number; status?: number; userId?: string }
export interface CommentPageQuery { targetType: string; targetId: string; parentId?: string; lastId?: string; pageSize?: number }
export interface ActivityPageQuery { lastId?: string; pageSize?: number; category?: number; status?: number; keyword?: string }
export interface ExamPageQuery { lastId?: string; pageSize?: number; category?: number; status?: number; keyword?: string }
export interface InteractTargetQuery { targetType: string; targetId: string }

export interface PageResultActivityListBO { list: ActivityListBO[]; hasMore: boolean; nextCursor: string }
export interface PageResultCommentVO { list: CommentVO[]; hasMore: boolean; nextCursor: string }
export interface PageResultReplyVO { list: ReplyVO[]; hasMore: boolean; nextCursor: string }
export interface PageResultExamVO { list: ExamVO[]; hasMore: boolean; nextCursor: string }
export interface PageResultPostListBO { list: PostListBO[]; hasMore: boolean; nextCursor: string }

export interface AuditTextCheckRequest { targetType: string; targetId: string; content: string; scene: number; openid: string }
export interface AuditMediaCheckRequest { targetType: string; targetId: string; mediaUrl: string; mediaType: number; scene: number; openid: string }
export interface AuditCheckResultVO { passed: boolean; pending: boolean; traceId: string; suggest: string; label: number }
export interface WxMediaAuditCallbackRequest { version: number; appid: string; traceId: string; errcode: number; errmsg: string; result: ResultInfo; detail: unknown[]; event: string; fromUserName: string; msgType: string; createTime: number; toUserName: string }
export interface ResultInfo { suggest: string; label: number }
export interface BindQrInfo { scene: string; ticket: string; qrUrl: string; expireAt: string }
export interface DetailInfo { strategy: string; errcode: number; suggest: string; label: number; prob: number }

export interface EventSectionRequest { sectionType: string; title: string; content: string; sortOrder: number }
export interface EventActionRequest { actionType: number; label: string; description: string; targetValue: string; attachmentId?: string; attachmentObjectKey?: string; isRequired: boolean; sortOrder: number }