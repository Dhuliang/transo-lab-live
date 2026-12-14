# 实验 Live (`@transo/transo-lab-live`)

[English](README_en.md) | 中文

**实验 Live（Lab Live）** 是面向 Transo DeepSeek Harness (DSH) 的开源实时湿实验数字孪生与自动化移液工作站监控插件。它将 3D 机械臂与 96 孔板工作台、Nano Banana 光学视觉巡检相机、实时环境遥测以及 DSH 主 Agent 异常自动唤醒闭环整合在同一个主面板中。

基于 Transo 统一开源插件标准 [`test0dev/transo-plugin-template`](https://github.com/test0dev/transo-plugin-template) 构建。

## 核心能力

- **Three.js 3D 湿实验数字孪生工作台**：实时渲染 8 通道移液机械臂关节与 TCP 位姿、吸头架、试剂槽与 96 孔 SBS 微孔板液面变化，支持暂停/恢复、倍速控制、阶段跳转与故障注入。
- **96 孔板实时热图与多阶段实验流程**：完整覆盖 `STAGE_1_SELF_CHECK` → `STAGE_2_ASPIRATE_DISPENSE` → `STAGE_3_MIX_TRANSFER` → `STAGE_4_INCUBATION_TELEMETRY` → `STAGE_5_PLATE_SCAN` → `COMPLETED` 五阶段生命周期，实时追踪孔位液量、浓度梯度、OD450 与荧光 RFU。
- **Nano Banana 光学视觉巡检**：内置 6 张高保真洁净室实验室预设光学影像（`assets/banana/`），并支持通过 Google Nano Banana 3 API 实时生成指定机位与孔位（`overhead`、`well_closeup`、`plate_scan`、`incubator`、`arm_closeup`）的光学巡检画面。
- **Real-World JSON 事件流与 SSE 实时推送**：基于版本化 Zod 协议（`lab-live/1.0`）持续输出设备遥测、视觉帧、告警与恢复事件。
- **DSH 主 Agent 异常自动唤醒闭环**：检测到气泡/液量不足（`LIQUID_SHORTFALL_BUBBLE`）、培养箱温漂（`INCUBATOR_TEMP_DRIFT`）或机械臂扭矩碰撞保护（`ARM_TORQUE_COLLISION`）时，按 `wakeupCooldownMs` 冷却策略自动将结构化 JSON 与最新光学图片派发给绑定的 DSH 主会话（支持 `followup` / `steer` / `inject` 及手动一键唤醒）。

## Nano Banana 3 配置

插件默认优先使用内置的高清湿实验光学资产（`banana-preset`），离线即可完整运行；如需启用 **Nano Banana 3 实时光学抓拍**（`banana-live`），可在启动 DSH 前配置环境变量：

```sh
export GEMINI_API_KEY="your-google-ai-studio-api-key"
# 或 export GOOGLE_API_KEY="your-google-ai-studio-api-key"
```

也可在 `cordis.patch.yml` 或主面板右上角配置中调整模型与端点参数：

```yaml
- insert:
    - id: transo-lab-live
      name: '@transo/transo-lab-live'
      config:
        enabled: true
        autoStart: true
        autoCallAgent: true
        wakeupCooldownMs: 5000
        bananaModel: 'gemini-nano-banana-3'
        bananaApiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta'
```

## API 路由（挂载在 DSH 原生 `/api` 通道）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/lab-live/state` | 获取当前完整实验世界快照（`LabWorldSnapshot`） |
| `GET` | `/api/lab-live/events` | 订阅实时 SSE 事件流（`hello` / `event` / `state` / `agent_notified` / `config_updated`） |
| `GET` | `/api/lab-live/asset` | 按 `id` 读取内置或实时生成的 Nano Banana 光学影像 |
| `POST` | `/api/lab-live/control` | 下发仿真与硬件恢复指令（启停、调速、跳转阶段、注入异常、重吸排、稳定温控、复位急停等） |
| `POST` | `/api/lab-live/dispatch` | 手动派发结构化事件与光学图像唤醒/注入 DSH 主 Agent |
| `POST` | `/api/lab-live/banana/generate` | 触发指定机位/孔位的 Nano Banana 光学图像抓拍 |
| `PATCH` / `POST` | `/api/lab-live/config` | 动态更新自动唤醒开关、冷却时间、绑定会话与 Banana 模型参数 |

## 本地挂载到 DSH Profile（Desktop 与 Web）

先在本仓库构建产物：

```sh
pnpm install
pnpm build
pnpm verify
```

### 1. 挂载到 Desktop Profile (`~/.dsh/profiles/desktop`)

1. 编辑 `~/.dsh/profiles/desktop/package.json`，在 `dependencies` 中添加本地链接，并将 `@transo/transo-lab-live` 加入 `dsh.profile.bundles`：

```json
{
  "dependencies": {
    "@transo/transo-lab-live": "link:/Users/huliang/Desktop/deepseek-harness/transo-lab-live"
  },
  "dsh": {
    "profile": {
      "bundles": [
        "@deepseek-ai/dsh-base",
        "@deepseek-ai/dsh-web-app",
        "@transo/transo-lab-live"
      ]
    }
  }
}
```

2. 在 `~/.dsh/profiles/desktop` 中执行 `pnpm install`，随后重启 Transo Desktop。

### 2. 挂载到 Web Profile (`~/.dsh/profiles/web`)

1. 编辑 `~/.dsh/profiles/web/package.json`，按同样方式添加本地 `link:` 依赖与 bundle 声明：

```json
{
  "dependencies": {
    "@transo/transo-lab-live": "link:/Users/huliang/Desktop/deepseek-harness/transo-lab-live"
  },
  "dsh": {
    "profile": {
      "bundles": [
        "@deepseek-ai/dsh-base",
        "@deepseek-ai/dsh-web-app",
        "@transo/transo-lab-live"
      ]
    }
  }
}
```

2. 在 `~/.dsh/profiles/web` 中执行 `pnpm install`，然后启动 DSH Web 服务即可在侧边栏看到 **实验 Live** 入口。

## 本地开发与校验

```sh
pnpm install      # 安装依赖
pnpm hooks        # 启用 .githooks/pre-commit 钩子
pnpm build        # 构建 lib/index.js 与 lib/client.js（Three.js 内联打包至 client）
pnpm typecheck    # TypeScript 严格类型检查
pnpm test         # 运行单元与协议测试
pnpm verify       # 校验开源字段、版本规范与构建产物
```

## 开源协议

MIT © Transo
