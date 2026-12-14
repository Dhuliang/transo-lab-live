# Lab Live (`@transo/transo-lab-live`)

English | [中文](README.md)

**Lab Live** (`实验 Live`) is an open-source real-time wet-lab digital twin and automated liquid-handling workstation plugin for Transo DeepSeek Harness (DSH). It unifies a Three.js 3D robotic gantry and 96-well deck view, Nano Banana optical inspection cameras, live environmental telemetry, and autonomous DSH Main Agent alert wakeup in a single DSH workspace panel.

Built on the unified Transo open-source plugin standard ([`test0dev/transo-plugin-template`](https://github.com/test0dev/transo-plugin-template)).

## Features

- **Three.js 3D Wet-Lab Digital Twin**: Live rendering of an 8-channel robotic pipettor gantry, tip racks, reagent troughs, and a 96-well SBS microplate with play/pause, speed scaling, stage jumping, and interactive fault injection.
- **96-Well Live Matrix & 5-Stage Assay Pipeline**: Tracks `STAGE_1_SELF_CHECK` → `STAGE_2_ASPIRATE_DISPENSE` → `STAGE_3_MIX_TRANSFER` → `STAGE_4_INCUBATION_TELEMETRY` → `STAGE_5_PLATE_SCAN` → `COMPLETED` with real-time volume, serial dilution concentration, OD450 absorbance, and fluorescence RFU readouts.
- **Nano Banana Optical Inspection**: Ships with 6 photorealistic cleanroom lab preset captures under `assets/banana/` and supports live on-demand optical generation via Google Nano Banana 3 across `overhead`, `well_closeup`, `plate_scan`, `incubator`, and `arm_closeup` cameras.
- **Versioned Real-World JSON & SSE Stream**: Emits Zod-validated (`lab-live/1.0`) telemetry, vision captures, alerts, and recovery events over DSH's native `/api` HTTP/SSE carrier.
- **Autonomous DSH Main Agent Wakeup**: On `LIQUID_SHORTFALL_BUBBLE`, `INCUBATOR_TEMP_DRIFT`, or `ARM_TORQUE_COLLISION`, dispatches structured event payloads plus the latest optical camera image to the bound DSH session with cooldown protection (`wakeupCooldownMs`), plus one-click manual `followup` / `steer` / `inject` dispatch.

## Nano Banana 3 Configuration

Preset wet-lab camera assets (`banana-preset`) work out of the box with zero external keys. To enable live optical image generation (`banana-live`) with Nano Banana 3, expose a Google AI Studio key in the environment where DSH runs:

```sh
export GEMINI_API_KEY="your-google-ai-studio-api-key"
# or export GOOGLE_API_KEY="your-google-ai-studio-api-key"
```

Runtime defaults live in `cordis.patch.yml` and can also be patched live via the UI or `/api/lab-live/config`:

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

## HTTP & SSE Routes

| Method | Route | Description |
| --- | --- | --- |
| `GET` | `/api/lab-live/state` | Returns the current `LabWorldSnapshot` |
| `GET` | `/api/lab-live/events` | Real-time SSE stream (`hello` / `event` / `state` / `agent_notified` / `config_updated`) |
| `GET` | `/api/lab-live/asset` | Serves preset or live-generated Nano Banana optical images by `id` |
| `POST` | `/api/lab-live/control` | Executes simulator and recovery actions (`start`, `pause`, `resume`, `reset`, `set_speed`, `jump_stage`, `inject_anomaly`, `resolve_alert`, `reaspirate_well`, `stabilize_incubator`, `home_arm`, `estop`, `focus_camera`) |
| `POST` | `/api/lab-live/dispatch` | Dispatches an event/alert and optional latest optical image to the bound DSH Main Agent |
| `POST` | `/api/lab-live/banana/generate` | Generates or refreshes a Nano Banana optical camera frame |
| `PATCH` / `POST` | `/api/lab-live/config` | Patches `autoCallAgent`, `wakeupCooldownMs`, `boundSessionId`, `bananaModel`, or `bananaApiBaseUrl` |

## Mounting Locally into DSH Profiles (Desktop & Web)

Build the plugin artifacts first:

```sh
pnpm install
pnpm build
pnpm verify
```

### 1. Desktop Profile (`~/.dsh/profiles/desktop`)

1. Add a local `link:` dependency and bundle entry to `~/.dsh/profiles/desktop/package.json`:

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

2. Run `pnpm install` inside `~/.dsh/profiles/desktop` and restart Transo Desktop.

### 2. Web Profile (`~/.dsh/profiles/web`)

1. Add the same local `link:` dependency and bundle entry to `~/.dsh/profiles/web/package.json`:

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

2. Run `pnpm install` inside `~/.dsh/profiles/web` and start the DSH Web server. **Lab Live** will appear in the sidebar.

## Development & Verification

```sh
pnpm install      # Install dependencies
pnpm hooks        # Activate .githooks/pre-commit
pnpm build        # Build lib/index.js and lib/client.js (bundles three into client)
pnpm typecheck    # Run strict TypeScript typechecking
pnpm test         # Run unit and protocol tests
pnpm verify       # Verify open-source, manifest, and build artifact rules
```

## License

MIT © Transo
