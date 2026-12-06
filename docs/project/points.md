# 服务时长与本人积分

协议权威为 [服务时长操作](../../../contracts/api/paths/service-hours.yaml)、[Schema](../../../contracts/api/schemas/service-hours.yaml) 与保留的 [积分受理/材料操作](../../../contracts/api/paths/points.yaml)、[Schema](../../../contracts/api/schemas/points.yaml)，业务规则见 [服务时长与积分交接](../../../contracts/docs/coordination/service-hours-points.md)；消费输入由 [contracts.lock.json](../../scripts/contracts.lock.json) 固定到 Contracts `ee90d3b`（service-hours-r1）。原整数积分申请、账本与汇总已退役，项目无生产积分数据，页面直接替换；人员/绑定沿用 [固定 r5 输入](independent-person-r5.md)。User 是操作与提交账号，服务事实归当前绑定的 Person；旧 User 双读和 LEGACY 兼容不属于当前基线。

## 页面与状态

“我的”进入 [人员积分页](../../subpkg_user/pages/person-points/index.ts)，展示服务端分类积分与时长汇总（ServiceMySummary）及本人时长记录（listMyServiceRecords，cursor 分页、类别筛选）。积分是恰好两位小数的十进制字符串，次数、分钟与分类分直接消费 Provider 结果，不在客户端重算折算；`excludedPartialPeriodCount` 大于 0 时提示日期不详记录部分相交未计入。记录含认定与撤销状态，点击进入同页 `recordId` 范围视图读取不可变认定历史（getMyServiceRecordHistory：首次认定、更正、撤销按发生顺序）。无绑定、档案不可用、依赖故障和真实空账本分开；响应按当前 personId 校验，绑定变化立即移除旧账。

“我的积分”提供 [时长提议](../../subpkg_user/pages/points-apply/index.ts)、「提议记录」与 [我的服务安排](../../subpkg_user/pages/service-assignments/index.ts) 入口。提议表单先选类型（补录 MISSING_RECORD / 考勤异常 ATTENDANCE_EXCEPTION / 时长更正 DURATION_CORRECTION），再选目标：SESSION 来自本人已安排场次（异常核实只列有 attendanceIssue 的场次），RECORD 来自本人有效记录并携带当前 expectedVersion，OFFLINE 填写事项与真实发生日期。SESSION/RECORD 目标固定沿用原组织与类别，受理组织不在候选中时禁止提交；OFFLINE 自行选择类别与受理组织。申报分钟为正整数，说明不超过 2000 字，材料可选（0～9 份）。资格不足或依赖失败不允许新提交；提交未知结果锁定原表单，用原操作恢复；成功后可进入详情，不把提交成功当作时长认定。

[提议记录](../../subpkg_user/pages/points-applications/index.ts) 提供全部/待审核/已通过/已驳回/已结束筛选、cursor 分页、失败重试和刷新。翻页失败保留已读记录，筛选/刷新丢弃旧响应。历史读取不以当前仍有提议资格为前提。

[提议详情](../../subpkg_user/pages/points-application/index.ts) 展示提交事实、目标（SESSION/RECORD 尽力读取本人安排/记录补全标题，失败不隐藏提议）、真实审核/结束状态与处理说明；通过后展示核定分钟并可进入 `recordId` 认定历史。驳回/结束可进入新提议，不能沿用旧材料自动重交。PENDING 提议提供本人结束入口，理由必填；首次结束需原生二次确认，取消保留理由且不发起操作，未知结果恢复沿用原操作且不重复确认；原受理周期失效后仍可结束，管理员先完成审核时展示真实审核结果，不宣称结束成功。结束意图只在当前 Page 实例保留。材料元数据逐件读取且关联原提议（proposalId），单件失败不隐藏审核结果；每次预览重新授权获取短签名，使用无 Bearer 的签名下载，不把签名放进 render data/Storage 或日志。仅使用临时文件，文档关闭菜单，图片/视频菜单在平台支持时关闭；返回、页面销毁/普通后台隐藏、绑定变化后尽力清理。

[服务安排列表](../../subpkg_user/pages/service-assignments/index.ts) 仅显示本人被安排场次（listMyServiceAssignments，按发生日期倒序、cursor 分页）。[场次详情](../../subpkg_user/pages/service-assignment/index.ts) 展示事项、场次、出席方式与参与状态；CHECK_IN_OUT 场次在 `[startsAt, endsAt)` 窗口内提供本人签到、签到后且不晚于 endsAt 提供签退，按钮门槛只是展示判断，窗口与事件唯一性由服务端裁决。时间以服务端接受时刻为准，禁止补传；每种事件至多一次，重复提交只回放原事件。未知结果保留原操作句柄，恢复先读当前安排，已记录事件直接按事实确认，不再 POST；明确拒绝后刷新事实。候选分钟、考勤异常（缺少签到/签退/不足一分钟）与已认定状态如实展示；异常可跳转发起核实提议。事项或场次取消后停止新的签到与首次认定；FIXED/MANUAL 场次本人无需签到。已认定参与携带 recordId 时进入认定历史。

## 逻辑意图与材料

[提议/结束/签到签退/上传操作](../../subpkg_user/services/points-operation.ts) 保留原正文和幂等 key。提议响应丢失时，有已知 ID 则先 GET，无 ID 按原 key 恢复，不用说明或列表猜测。结束未知结果先重读原提议，仍 PENDING 才按原意图重放；审核竞争获胜返回真实终态。不删除、不转交旧提议、不自动重新申报。历史 submittedUserId、submittedBindingId、membershipId 与材料原 ownerUserId 不随换绑改写。

私有上传保留 POINTS 用途，按 [COS 工具](../../utils/cos.ts) 的单 PutObject 与限定头策略发送；未知 PUT 先用原 uploadId/index/key 登记恢复，不静默换对象/换 key。登记后材料 24 小时内可原子绑定唯一提议，绑定后随提议保留；签名按每次授权获取，不缓存为公开 URL，不借用 Article/Post/LearningTask 的媒体语义。

受理候选必须是服务端完整合法集合；唯一候选可预选，多项明确选择，消失的选项不保留，缺失/失败不是无组织。申请与历史展示按服务端状态，不伪造审核字段或凭客户端阶段授权。

## 活动报名资格

含平台报名的活动按 [报名资格操作](../../../contracts/api/paths/service-hours.yaml) 预检（getMyActivityRegistrationEligibility）：DENIED 时首次提交与本人取消后恢复被阻止并说明原因（范围外/需人员绑定），已有效报名的修改沿用原规则不受该预检阻止；预检失败不宣称 DENIED，提交时服务端仍逐次复核。提交返回 `activity-registration-ineligible` 403 时保留草稿、禁止直接重提，重新查询须显式发起；依赖不明 503 走未知结果恢复。

## 通知与订阅

时长提议结果 SERVICE_PROPOSAL_APPROVED / SERVICE_PROPOSAL_REJECTED 复用消息中心的 SYSTEM 文字快照及普通已读流程，归 POINTS 接收偏好，无详情目标时不猜跳转，不迁移旧账号通知/草稿。原 POINT_APPLICATION_* / POINT_GRANT_* 类型已退役。微信订阅场景仍为 POINTS_APPLY，沿用共享审核模板与既有订阅规则。

## 验证入口与待验

[消费契约测试](../../scripts/test-points.mjs) 按 contracts.lock 校验 canonical 操作集与 DTO/幂等/游标/私有材料/账号隔离；[提议表单 Page 测试](../../scripts/test-points-apply-page.mjs)、[记录 Page 测试](../../scripts/test-points-record-pages.mjs) 与 [服务安排 Page 测试](../../scripts/test-service-assignments-page.mjs) 使用 Node 替身验证入口、资格/组织/目标派生、上传失败、重复提交、UNKNOWN 恢复、签到签退窗口与绑定清理；不是微信运行时或真实 Backend 证据。原 r6 真实 Backend HTTP 编排（run-points-backend-http.ps1 / PointsMiniConsumerBackend.java / test-points-backend-http.mjs）随旧 Provider fixture 退役成为历史证据，保留在 [operations](../operations/README.md)，不能作为 service-hours-r1 的 Provider 验收。真实绑定/换号、受理周期、终审竞争/幂等、服务端窗口与事件唯一性、人员账务归属、材料授权、真实 COS/STS/ACL/CORS/内容检查、微信内存/进度与真机签到链路仍需独立验收。
