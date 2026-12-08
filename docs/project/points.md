# 统一积分与本人服务事实

协议权威为 [统一积分操作](../../../contracts/api/paths/points-program.yaml)、[Schema](../../../contracts/api/schemas/points-program.yaml)、[参与事项与时长认定](../../../contracts/api/paths/service-hours.yaml)、[Schema](../../../contracts/api/schemas/service-hours.yaml) 与保留的 [积分受理/材料操作](../../../contracts/api/paths/points.yaml)、[Schema](../../../contracts/api/schemas/points.yaml)，业务规则见 [统一积分与学习任务接入](../../../contracts/docs/coordination/points-program.md) 与 [参与事项与时长认定](../../../contracts/docs/coordination/service-hours-points.md)；消费输入由 [contracts.lock.json](../../scripts/contracts.lock.json) 固定到 Contracts `bdd5a8a`。原服务时长个人汇总（service-summary）已退役，由方案范围的统一积分查询承接；项目无生产积分数据，页面直接替换。人员/绑定沿用 [固定 r5 输入](independent-person-r5.md)。User 是操作与提交账号，服务与计分事实归当前绑定的 Person；旧 User 双读和 LEGACY 兼容不属于当前基线。

## 页面与状态

“我的”进入 [人员积分页](../../subpkg_user/pages/person-points/index.ts)：先选计分方案（listMyPointsPlans，唯一方案预选、停用方案标注、换绑不搬迁历史）与业务期间（from/through 必填，默认本年至今），按方案读取个人汇总（getMyPointsSummary：总分与各项目分/次数/分钟）与计分明细（listMyPointsEntries，cursor 分页、项目筛选）。分数是恰好两位小数的十进制字符串，直接消费 Provider 结果，不在客户端重算折算；待核对、待更新、未计入与撤销明细按服务端 state/reasonCode/statusText 展示，依赖未知不可伪装成零分。明细点击进入同页 `planId+entryId` 范围视图（getMyPointsEntry：来源、入账时刻、最近更正与不可变 changes 历史），来源可跳转学习任务详情、时长认定历史或竞赛申报详情。“时长记录”tab 保留本人服务记录（listMyServiceRecords，类别含志愿服务/办公室值班/社会实践，期间与积分查询一致）与 `recordId` 认定历史深链（getMyServiceRecordHistory：首次认定、更正、撤销按发生顺序）。无方案是诚实空态而非错误，时长记录仍可查看；无绑定、档案不可用、依赖故障和真实空账本分开；响应按当前 personId 校验，绑定变化立即移除旧账。

“我的积分”提供 [时长提议](../../subpkg_user/pages/points-apply/index.ts)、[竞赛申报](../../subpkg_user/pages/competition-claim/index.ts)、[申报记录](../../subpkg_user/pages/points-applications/index.ts) 与 [我的服务安排](../../subpkg_user/pages/service-assignments/index.ts) 入口。

时长提议表单先选类型（补录 MISSING_RECORD / 考勤异常 ATTENDANCE_EXCEPTION / 时长更正 DURATION_CORRECTION），再选目标：SESSION 来自本人已安排场次（异常核实只列有 attendanceIssue 的场次），RECORD 来自本人有效记录并携带当前 expectedVersion，OFFLINE 填写事项与真实发生日期。SESSION/RECORD 目标固定沿用原组织与类别，受理组织不在候选中时禁止提交；OFFLINE 自行选择类别与受理组织。计分项目含志愿服务、办公室值班与社会实践；社会实践可只确认出席，申报分钟选填，志愿服务/值班仍必填正整数。说明不超过 2000 字，材料可选（0～9 份）。资格不足或依赖失败不允许新提交；提交未知结果锁定原表单，用原操作恢复；成功后可进入详情，不把提交成功当作时长认定。

竞赛申报表单按受理组织读取开放申报（listMyPointsIntakeOptions，仅 COMPETITION_CLAIM 选项，唯一选项预选）与已登记赛事（listClaimableCompetitionEditions）；可选已登记赛事或手填赛事名称/主办方/届次/赛项，两种形态互斥（registeredEditionId 与手填字段不同时出现）。奖项（参与/校级/省级/国家级及以上）与说明必填，参赛证明 1～9 份必附；发生日期与赛事类型选填，方案接受的类型与证明要求如实提示。赛事列表读取失败不阻断手填，也不证明无赛事；组织未开放竞赛申报是诚实提示。提交沿用 POINTS_APPLY 订阅场景与 POINTS 私有材料上传；手填赛事为待核实信息，认定以服务端审核为准。

[申报记录](../../subpkg_user/pages/points-applications/index.ts) 双 tab：时长提议（全部/待审核/已通过/已驳回/已结束筛选）与竞赛申报（listMyCompetitionClaims），各自 cursor 分页、失败重试和刷新，翻页失败保留已读记录，筛选/刷新/tab 切换丢弃旧响应。历史读取不以当前仍有申报资格为前提。

[提议详情](../../subpkg_user/pages/points-application/index.ts) 与 [竞赛申报详情](../../subpkg_user/pages/competition-claim-detail/index.ts) 展示提交事实、真实审核/结束状态与处理说明；批准决议始终携带认定记录与版本，志愿服务/值班另含核定分钟，社会实践仅出席认定时省略分钟并如实展示“仅确认出席”；通过后可进入 `recordId` 认定历史，竞赛通过后引导查看积分明细。材料元数据逐件读取并分别校验 proposalId / competitionClaimId 绑定，单件失败不隐藏审核结果；每次预览重新授权获取短签名，使用无 Bearer 的签名下载，不把签名放进 render data/Storage 或日志。仅使用临时文件，文档关闭菜单，图片/视频菜单在平台支持时关闭；返回、页面销毁/普通后台隐藏、绑定变化后尽力清理。PENDING 提供本人结束入口，理由必填；首次结束需原生二次确认，取消保留理由且不发起操作，未知结果恢复沿用原操作且不重复确认；原受理周期失效后仍可结束，管理员先完成审核时展示真实审核结果，不宣称结束成功。结束意图只在当前 Page 实例保留。竞赛申报的已登记赛事名尽力读取（失败回退“以服务端记录为准”），不隐藏申报本身。驳回/结束可进入新申报，不能沿用旧材料自动重交。

[服务安排列表](../../subpkg_user/pages/service-assignments/index.ts) 仅显示本人被安排场次（listMyServiceAssignments，按发生日期倒序、cursor 分页）。[场次详情](../../subpkg_user/pages/service-assignment/index.ts) 展示事项、场次、出席方式与参与状态；CHECK_IN_OUT 场次在 `[startsAt, endsAt)` 窗口内提供本人签到、签到后且不晚于 endsAt 提供签退，按钮门槛只是展示判断，窗口与事件唯一性由服务端裁决。时间以服务端接受时刻为准，禁止补传；每种事件至多一次，重复提交只回放原事件。未知结果保留原操作句柄，恢复先读当前安排，已记录事件直接按事实确认，不再 POST；明确拒绝后刷新事实。候选分钟、考勤异常（缺少签到/签退/不足一分钟）与已认定状态如实展示；异常可跳转发起核实提议。事项或场次取消后停止新的签到与首次认定；FIXED/MANUAL 场次本人无需签到。已认定参与携带 recordId 时进入认定历史。

## 逻辑意图与材料

[提议/竞赛申报/结束/签到签退/上传操作](../../subpkg_user/services/points-operation.ts) 保留原正文和幂等 key。响应丢失时，有已知 ID 则先 GET，无 ID 按原 key 恢复，不用说明或列表猜测。结束未知结果先重读原提议/申报，仍 PENDING 才按原意图重放；审核竞争获胜返回真实终态。不删除、不转交旧提议/申报、不自动重新申报。历史 submittedUserId、submittedBindingId、membershipId 与材料原 ownerUserId 不随换绑改写。

私有上传保留 POINTS 用途，按 [COS 工具](../../utils/cos.ts) 的单 PutObject 与限定头策略发送；未知 PUT 先用原 uploadId/index/key 登记恢复，不静默换对象/换 key。登记后材料 24 小时内可原子绑定唯一时长提议或竞赛申报，绑定后随业务保留并只返回 proposalId 或 competitionClaimId 之一；登记响应携带任一绑定或缺少 unboundExpiresAt 都视为不一致。签名按每次授权获取，不缓存为公开 URL，不借用 Article/Post/LearningTask 的媒体语义。

受理候选必须是服务端完整合法集合；唯一候选可预选，多项明确选择，消失的选项不保留，缺失/失败不是无组织。申请与历史展示按服务端状态，不伪造审核字段或凭客户端阶段授权。

## 活动报名资格

含平台报名的活动按 [报名资格操作](../../../contracts/api/paths/service-hours.yaml) 预检（getMyActivityRegistrationEligibility）：DENIED 时首次提交与本人取消后恢复被阻止并说明原因（范围外/需人员绑定），已有效报名的修改沿用原规则不受该预检阻止；预检失败不宣称 DENIED，提交时服务端仍逐次复核。提交返回 `activity-registration-ineligible` 403 时保留草稿、禁止直接重提，重新查询须显式发起；依赖不明 503 走未知结果恢复。

## 通知与订阅

时长提议结果 SERVICE_PROPOSAL_APPROVED / SERVICE_PROPOSAL_REJECTED 与竞赛终审 COMPETITION_CLAIM_APPROVED / COMPETITION_CLAIM_REJECTED 复用消息中心的 SYSTEM 文字快照及普通已读流程，归 POINTS 接收偏好（九类别 33 类型 × 三渠道 = 99 组合），主体分别为 SERVICE_PROPOSAL/proposalId 与 COMPETITION_CLAIM/claimId，无详情目标时不猜跳转，不迁移旧账号通知/草稿。微信订阅场景仍为 POINTS_APPLY，沿用共享审核模板与既有订阅规则。

## 验证入口与待验

[消费契约测试](../../scripts/test-points.mjs) 按 contracts.lock 校验 canonical 操作集与方案/汇总/明细/申报 DTO、幂等、游标、私有材料与账号隔离；[提议表单 Page 测试](../../scripts/test-points-apply-page.mjs)、[积分/记录 Page 测试](../../scripts/test-points-record-pages.mjs)、[竞赛申报 Page 测试](../../scripts/test-competition-claim-pages.mjs) 与 [服务安排 Page 测试](../../scripts/test-service-assignments-page.mjs) 使用 Node 替身验证入口、资格/组织/目标派生、上传失败、重复提交、UNKNOWN 恢复、签到签退窗口与绑定清理；不是微信运行时或真实 Backend 证据。原 r6 真实 Backend HTTP 编排随旧 Provider fixture 退役成为历史证据，保留在 [operations](../operations/README.md)。真实绑定/换号、受理周期、终审竞争/幂等、服务端窗口与事件唯一性、人员账务归属、材料授权、真实 COS/STS/ACL/CORS/内容检查、微信内存/进度与真机签到链路仍需独立验收。
