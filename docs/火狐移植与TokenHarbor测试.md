# 火狐（Firefox）移植落地与 Token Harbor 链路测试

> 分支：`codex/firefox-port`　基线：`8731dcf`（版本 3.5.4）
> 关联文档：`docs/火狐兼容性评估清单.md`（评估结论与依据）
> 说明：本文件记录本轮已落地的改造与测试步骤。改造已通过仓库单元测试；
> **真机 Firefox 运行验证仍需按第 3、4 节执行**，标「需实测」的项以真机为准。

---

## 1. 本轮落地了什么

### 1.1 跨浏览器兼容层（新增）

- `shared/browser-compat.js`：在所有后台依赖之前、每个动态注入脚本之前加载。
  - Firefox 下把 Promise 版 `browser.*` 别名到 `chrome.*`，使现有 388 处
    `await chrome.*` / `.catch()` 语义继续成立；Chrome 下不变（`browser` 不存在）。
  - `browsingData.remove*`：Firefox 忽略 `origins`，自动补出 `hostnames`。
  - `proxy.onProxyError` ↔ `proxy.onError` 双向别名（两平台事件名不同）。
  - `sidePanel` / `debugger`：Firefox 缺失的 API 提供安全占位（debugger 快速失败）。
  - `storage.session` 在内容脚本不可用：自动改为经后台消息代理读写，
    并暴露 `MultiPageBrowserCompat.handleInternalMessage` 供后台路由器接管。
  - `MultiPageBrowserCompat.withCompatFiles()`：把兼容层插入任意注入文件列表首位。

### 1.2 调用点修复（Chrome/Firefox 双兼容）

- `background.js`
  - 消息路由器在分发前先交给 `MultiPageBrowserCompat.handleInternalMessage`
    （承载 `storage.session` 代理通道）。
  - `notifyChromeNotification`：改为「回调/Promise 谁先返回用谁」，
    避免 Firefox 只返回 Promise、回调永不触发导致的挂起。
  - `STEP8_STRATEGIES`：无 `chrome.debugger` 时剔除 debugger 轮次，
    改用内容脚本 `requestSubmit` / `nativeClick` / `pointerClick` / `dispatchClick`。
  - `clickWithDebugger`：不可用时快速失败，不再抛 `TypeError`。
  - 动态注入统一走 `withBrowserCompatFiles()`。
- `background/ip-proxy-core.js`：`proxy.settings.set/get` 与
  `webRequest.handlerBehaviorChanged` 同样改为回调/Promise 兼容，避免 Firefox 卡死。
- `flows/openai/content/openai-auth.js`：新增 `pointerClick` 策略，按
  pointerdown/mousedown/pointerup/mouseup/click 顺序派发事件，替代 CDP 点击。
- `flows/tokenharbor/background/register-runner.js`：写 key 文件时 Firefox 拒绝
  `downloads.download` 的 `data:` URL。改成按上下文选择 URL 方案：Firefox 优先用
  后台事件页创建的 `blob:` URL；Chrome MV3 service worker 没有
  `URL.createObjectURL`，回退到 `data:` URL。两者互为兜底。
- `core/flow-kernel/tab-runtime.js`、`flows/kiro/...`、`flows/openai/.../fill-plus-checkout.js`：
  注入时补上兼容层。

### 1.3 构建与打包（新增）

- `scripts/firefox/build.js`（`npm run build:firefox`）产出 `dist/firefox/`：
  - 生成 Firefox 版 `manifest.json`：`background.scripts`（兼容层在最前、
    `background.js` 在最后）、`sidebar_action`、`browser_specific_settings.gecko`
    （最低 128）、剔除 `sidePanel`/`debugger`/`webRequestAuthProvider`、补 `webRequestBlocking`。
  - 重写 `background.js`，移除 Firefox 事件页不支持的 `importScripts()` 引导。
  - 复制运行时文件，跳过 `tests/`、`docs/`、`scripts/`、`*.md`、`*.py` 等开发文件。
- `package.json` 新增 `build:firefox`；`.gitignore` 忽略 `/dist/`。

### 1.4 回归测试（新增）

- `tests/browser-compat.test.js`：兼容层行为（别名、browsingData、session 代理、
  Chrome 幂等、`withCompatFiles`）。
- `tests/firefox-build.test.js`：构建产物清单校验。

---

## 2. 构建

```bash
npm run build:firefox      # 产出 dist/firefox/
node --test tests/browser-compat.test.js tests/firefox-build.test.js
```

---

## 3. 在 Firefox 中加载

1. 打开 `about:debugging#/runtime/this-firefox`。
2. 点「临时载入附加组件…」，选择 `dist/firefox/manifest.json`。
3. 载入后应无 manifest 校验错误；点击工具栏中的 FlowPilot 图标应展开侧边栏
   （Firefox 走 `sidebar_action`，不是 Chrome 的 side panel）。
4. 需要看后台日志/状态时：在 `about:debugging` 里点该扩展的「检查」，
   打开后台事件页控制台。扩展状态可在此查看：

   ```js
   await browser.storage.local.get('tokenHarborApiKeys');
   ```

> 最低版本要求 Firefox 128（ESR）。更低版本会因 `service_worker`/`side_panel`/
> DNR `modifyHeaders` 等差异启动异常。

---

## 4. Token Harbor（tokenharbor.ai）链路测试

链路定义：`flows/tokenharbor/`，6 个节点（`workflow.js`）。默认邮件 provider 为
`smsbower-mail`（service code `acz`），也可选 iCloud / 自定义邮箱。

### 4.1 前置准备

- 邮箱生成方式：注册邮箱必须来自邮箱生成器（如 Cloudflare 自定义域名转发到收信服务），
  不能用收信方地址直接注册。
- SMSBower 账号有余额（用于取验证邮件/短信链路）。
- 建议先配好 IP 代理，链路内含代理泄漏守卫。
- 先用 Chrome 跑一遍作为基线（见 4.4）。

### 4.2 操作步骤

1. 打开侧边栏，在 `#select-flow`（`sidepanel/sidepanel.html:105`）选择 **Token Harbor**。
2. 配置邮箱 provider / 生成器；如需代理由侧边栏代理面板开启。
3. 点 `#btn-auto-run`（`#btn-auto-run-now` 为内部运行按钮）开始，按 6 步执行：

| 节点 | 动作 | 期望结果 |
|---|---|---|
| `tokenharbor-open-signup` | 清 cookies 后打开 `https://tokenharbor.ai/login?mode=signup` | 日志「步骤 1：已打开…」；`state.tokenHarborRegisterTabId` 有值 |
| `tokenharbor-submit-signup` | 生成邮箱+密码，提交注册（邀请码留空） | 日志「步骤 2：已提交…」；进入验证待定 |
| `tokenharbor-enable-free-models` | 进入 dashboard 点 “Enable free models” | 记录 `tokenHarborFreeModelsEnabled` |
| `tokenharbor-fetch-verification-link` | 轮询邮箱取验证链接（30 次 × 5s） | `state.tokenHarborVerificationLink` 的 host 为 `tokenharbor.ai`、path 为 `/verify-email` |
| `tokenharbor-open-verification-link` | 打开验证链接 | 落回 `…/dashboard?verify=success`，状态 `verified` |
| `tokenharbor-create-api-key` | 打开 `/dashboard/api-keys` 创建 key | 生成 API key；写入 `storage.local.tokenHarborApiKeys` 并尝试下载 `FlowPilot/tokenharbor-api-keys.txt` |

### 4.3 Firefox 专项检查点（相对 Chrome 的差异）

- **cookie 清理**：步骤 1 只通过 `cookies.getAll/remove` 清理当前自动化标签页所属容器中的 Token Harbor cookies；无法确定容器时会跳过清理，避免影响其他 Firefox 容器。
- **验证链接轮询**：确认事件页回收后轮询能续上（后台若被回收，重新打开侧边栏观察状态）。
- **API key 下载**：Firefox 不再用被拒的 `data:` URL，改用 `blob:` URL 下载；
  若仍被浏览器策略拦截，key 依旧保存在 `storage.local`，可用 3.4 的控制台片段读取。
- **人机校验**：注册提交只执行一次。检测到 Cloudflare/captcha 后，自动运行进入 `waiting_human_verification`，用户在 Token Harbor 注册页手动完成人机验证，再回到侧栏点击“继续”。继续时只检查页面是否已经推进，不会在挑战期间重复点击或重复提交，也不保证可以减少 Cloudflare 的出现频率。

### 4.4 Chrome 基线对照

同样的 6 步在 Chrome 跑一遍，记录每步耗时与最终 key。Firefox 与 Chrome 结果一致
（同一邮箱/密码/邀请码策略）即视为链路通过；差异点逐条对照 4.3。

---

## 5. 兼容层专项验证（可选，覆盖 P0 项）

- **storage.session 桥**：跑一次 Gmail/163/2925/Inbucket 收信流程，
  控制台不应再出现 “Session storage unavailable”；同一验证码重复注入时不再重复提交。
- **proxy.onError**：开启代理并制造一次代理失败，确认后台记录到运行时错误。
- **debugger 降级**：跑 OpenAI 流程步骤 9，日志应出现 `pointer events` 等策略，
  不再出现 debugger 附加失败。
- **纯单元**：`node --test tests/tokenharbor-flow.test.js`（14 项）应全过。

---

## 6. 已知限制 / 待真机确认

- `proxy.settings` 的 `pacScript.data`、DNR `regexFilter`、`scripting` 的 `world`
  参数、`downloads.conflictAction`、`notifications` 行为：仅静态核对，**需真实 Firefox 实测**。
- 步骤 9 失去 CDP 点击后，`pointerClick` 成功率需在真机评估；若不足，
  现有降级是「失败后提示用户手动点击继续」。
- 事件页被回收后 60s 验证码轮询 / 240s OAuth 回调等待能否续跑：**需实测**。
