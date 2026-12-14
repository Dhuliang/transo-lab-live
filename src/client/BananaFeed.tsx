/**
 * Google Nano Banana 3 Optical Camera Viewer + Runtime Settings Modal.
 * Renders real wet-lab captures from /api/lab-live/asset?id=..., gallery scrubber,
 * on-demand Banana 3 generation, direct multimodal dispatch to Main Agent,
 * and Escape-dismissible Settings Modal.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { DEFAULT_BANANA_API_BASE_URL, DEFAULT_BANANA_MODEL, DEFAULT_WAKEUP_COOLDOWN_MS } from '../shared/constants.ts'
import type { BananaCamera, BananaCapture, LabRuntimeConfigView } from '../shared/protocol.ts'
import { assetUrl } from './api.ts'
import { cameraLabel, formatClock, L } from './i18n.ts'
import { dispatchToAgent, generateBananaCapture, updateConfig } from './store.ts'

/** Built-in preset gallery ids so users can scrub all 6 authentic Banana 3 lab captures anytime. */
const PRESET_GALLERY_FALLBACK: readonly BananaCapture[] = [
  {
    assetId: 'workstation-overview',
    url: assetUrl('workstation-overview'),
    localPath: 'assets/banana/workstation-overview.jpg',
    source: 'banana-preset',
    model: DEFAULT_BANANA_MODEL,
    camera: 'overhead',
    focusWell: null,
    caption: 'Automated 8-channel robotic liquid-handling workstation overhead calibration view',
    prompt: '',
    width: 1344,
    height: 756,
    mimeType: 'image/jpeg',
    capturedAt: '',
  },
  {
    assetId: 'plate-dispensing',
    url: assetUrl('plate-dispensing'),
    localPath: 'assets/banana/plate-dispensing.jpg',
    source: 'banana-preset',
    model: DEFAULT_BANANA_MODEL,
    camera: 'overhead',
    focusWell: null,
    caption: '96-well ELISA microplate active gradient dispensing capture',
    prompt: '',
    width: 1344,
    height: 756,
    mimeType: 'image/jpeg',
    capturedAt: '',
  },
  {
    assetId: 'well-bubble-anomaly',
    url: assetUrl('well-bubble-anomaly'),
    localPath: 'assets/banana/well-bubble-anomaly.jpg',
    source: 'banana-preset',
    model: DEFAULT_BANANA_MODEL,
    camera: 'well_closeup',
    focusWell: 'C4',
    caption: 'Well C4 high-magnification QC capture: trapped air bubble & meniscus shortfall',
    prompt: '',
    width: 1344,
    height: 756,
    mimeType: 'image/jpeg',
    capturedAt: '',
  },
  {
    assetId: 'incubator-telemetry-view',
    url: assetUrl('incubator-telemetry-view'),
    localPath: 'assets/banana/incubator-telemetry-view.jpg',
    source: 'banana-preset',
    model: DEFAULT_BANANA_MODEL,
    camera: 'incubator',
    focusWell: null,
    caption: 'Automated CO2 microplate incubator chamber optical telemetry view',
    prompt: '',
    width: 1344,
    height: 756,
    mimeType: 'image/jpeg',
    capturedAt: '',
  },
  {
    assetId: 'plate-fluorescence-scan',
    url: assetUrl('plate-fluorescence-scan'),
    localPath: 'assets/banana/plate-fluorescence-scan.jpg',
    source: 'banana-preset',
    model: DEFAULT_BANANA_MODEL,
    camera: 'plate_scan',
    focusWell: null,
    caption: '96-well ELISA & fluorescence microplate reader dose-response optical scan',
    prompt: '',
    width: 1344,
    height: 756,
    mimeType: 'image/jpeg',
    capturedAt: '',
  },
  {
    assetId: 'arm-torque-hold',
    url: assetUrl('arm-torque-hold'),
    localPath: 'assets/banana/arm-torque-hold.jpg',
    source: 'banana-preset',
    model: DEFAULT_BANANA_MODEL,
    camera: 'arm_closeup',
    focusWell: null,
    caption: 'Robotic gantry Z-axis actuator halted in torque safety-stop hold',
    prompt: '',
    width: 1344,
    height: 756,
    mimeType: 'image/jpeg',
    capturedAt: '',
  },
]

export interface BananaFeedProps {
  readonly latestCapture: BananaCapture | null
  readonly captures: readonly BananaCapture[]
  readonly focusWell: string | null
  readonly busyAction: string | null
  readonly compact?: boolean
  readonly onOpenSettings?: () => void
}

export function BananaFeed({
  latestCapture,
  captures,
  focusWell,
  busyAction,
  compact = false,
  onOpenSettings,
}: BananaFeedProps): ReactNode {
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null)
  const [captureCamera, setCaptureCamera] = useState<BananaCamera>('well_closeup')

  // Merge live captures from host with all 6 authentic preset captures (deduped by assetId)
  const gallery = useMemo<readonly BananaCapture[]>(() => {
    const map = new Map<string, BananaCapture>()
    if (latestCapture !== null) map.set(latestCapture.assetId, latestCapture)
    for (const c of captures) {
      if (!map.has(c.assetId)) map.set(c.assetId, c)
    }
    for (const preset of PRESET_GALLERY_FALLBACK) {
      if (!map.has(preset.assetId)) map.set(preset.assetId, preset)
    }
    return Array.from(map.values())
  }, [latestCapture, captures])

  // Auto-follow newest live capture when latestCapture updates
  useEffect(() => {
    if (latestCapture !== null) {
      setSelectedAssetId(latestCapture.assetId)
      setCaptureCamera(latestCapture.camera)
    }
  }, [latestCapture?.assetId])

  const activeCapture = useMemo<BananaCapture>(() => {
    if (selectedAssetId !== null) {
      const found = gallery.find(c => c.assetId === selectedAssetId)
      if (found !== undefined) return found
    }
    return latestCapture ?? gallery[0]!
  }, [selectedAssetId, gallery, latestCapture])

  const isLiveSource = activeCapture.source === 'banana-live'
  const cameraBadge =
    activeCapture.camera === 'well_closeup' && activeCapture.focusWell !== null
      ? `WELL ${activeCapture.focusWell} QC`
      : cameraLabel(activeCapture.camera)

  const handleCapture = async (): Promise<void> => {
    await generateBananaCapture({
      camera: captureCamera,
      focusWell: captureCamera === 'well_closeup' ? focusWell ?? 'C4' : null,
      aspectRatio: '16:9',
    })
  }

  const handleSendToAgent = async (): Promise<void> => {
    await dispatchToAgent({
      mode: 'followup',
      attachLatestImage: true,
      bypassCooldown: true,
      prompt: L(
        `请结合最新 Nano Banana 3 光学实拍（${cameraBadge}：${activeCapture.caption}）及当前实时实验 JSON 状态进行分析与必要处置。`,
        `Analyze this Nano Banana 3 optical camera capture (${cameraBadge}: ${activeCapture.caption}) together with the live wet-lab JSON telemetry and take action if needed.`,
      ),
    })
  }

  return (
    <div className="ll-banana-root">
      <div className="ll-banana-viewport">
        <img
          src={activeCapture.url}
          alt={activeCapture.caption}
          className="ll-banana-img"
          loading="eager"
        />
        <div className="ll-banana-reticle" aria-hidden="true" />

        <div className="ll-banana-top-bar">
          <span className="ll-banana-pill">{cameraBadge}</span>
          <span className={`ll-banana-pill ${isLiveSource ? 'is-live' : ''}`}>
            {isLiveSource ? 'Nano Banana 3 · Live' : 'Nano Banana 3 · Preset'}
          </span>
        </div>

        <div className="ll-banana-caption-bar">
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {activeCapture.caption}
          </span>
          {activeCapture.capturedAt !== '' && (
            <span style={{ flex: 'none', fontFamily: 'var(--ll-font-mono)', fontSize: 10, opacity: 0.8 }}>
              {formatClock(activeCapture.capturedAt)}
            </span>
          )}
        </div>
      </div>

      <div className="ll-banana-footer">
        <div className="ll-banana-actions">
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
            <select
              aria-label={L('抓拍机位', 'Capture camera angle')}
              value={captureCamera}
              onChange={ev => { setCaptureCamera(ev.target.value as BananaCamera) }}
              className="ll-btn ll-btn-xs"
              style={{ paddingRight: 4 }}
            >
              <option value="overhead">OVERHEAD</option>
              <option value="well_closeup">WELL C4 QC</option>
              <option value="incubator">INCUBATOR</option>
              <option value="plate_scan">PLATE SCAN</option>
              <option value="arm_closeup">ARM HEAD</option>
            </select>

            <button
              type="button"
              className="ll-btn ll-btn-xs ll-btn-cyan"
              disabled={busyAction === 'banana'}
              onClick={() => { void handleCapture() }}
            >
              {busyAction === 'banana'
                ? L('抓拍中…', 'Capturing…')
                : L('Banana 3 抓拍', 'Banana 3 Snap')}
            </button>

            <button
              type="button"
              className="ll-btn ll-btn-xs ll-btn-primary"
              disabled={busyAction === 'dispatch'}
              onClick={() => { void handleSendToAgent() }}
            >
              {L('发图给主 Agent', 'Send to Agent')}
            </button>
          </div>

          {onOpenSettings !== undefined && !compact && (
            <button
              type="button"
              className="ll-btn ll-btn-xs"
              onClick={onOpenSettings}
              title={L('配置 Nano Banana 3 API 与唤醒节流', 'Configure Nano Banana 3 API & Cooldown')}
            >
              {L('配置', 'Config')}
            </button>
          )}
        </div>

        <div className="ll-banana-strip" role="listbox" aria-label={L('光学实拍画廊', 'Optical Capture Gallery')}>
          {gallery.map(item => {
            const active = item.assetId === activeCapture.assetId
            return (
              <button
                key={item.assetId}
                type="button"
                role="option"
                aria-selected={active}
                className={`ll-banana-thumb ${active ? 'is-active' : ''}`}
                title={`${cameraLabel(item.camera)} — ${item.caption}`}
                onClick={() => {
                  setSelectedAssetId(item.assetId)
                  setCaptureCamera(item.camera)
                }}
              >
                <img src={item.url} alt={item.caption} loading="lazy" />
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}

export interface LabSettingsModalProps {
  readonly open: boolean
  readonly config: LabRuntimeConfigView | undefined
  readonly busy: boolean
  readonly onClose: () => void
}

export function LabSettingsModal({ open, config, busy, onClose }: LabSettingsModalProps): ReactNode {
  const [apiKey, setApiKey] = useState('')
  const [bananaModel, setBananaModel] = useState(config?.bananaModel ?? DEFAULT_BANANA_MODEL)
  const [bananaApiBaseUrl, setBananaApiBaseUrl] = useState(
    config?.bananaApiBaseUrl ?? DEFAULT_BANANA_API_BASE_URL,
  )
  const [wakeupCooldownMs, setWakeupCooldownMs] = useState(
    String(config?.wakeupCooldownMs ?? DEFAULT_WAKEUP_COOLDOWN_MS),
  )
  const [savedMsg, setSavedMsg] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setApiKey('')
    setSavedMsg(null)
    if (config !== undefined) {
      setBananaModel(config.bananaModel)
      setBananaApiBaseUrl(config.bananaApiBaseUrl)
      setWakeupCooldownMs(String(config.wakeupCooldownMs))
    }
  }, [open, config])

  // Escape key closes cleanly
  useEffect(() => {
    if (!open) return
    const onKeyDown = (ev: KeyboardEvent): void => {
      if (ev.key === 'Escape') {
        ev.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [open, onClose])

  if (!open) return null

  const handleSave = async (): Promise<void> => {
    const parsedCooldown = Number.parseInt(wakeupCooldownMs, 10)
    const cooldown = Number.isNaN(parsedCooldown)
      ? DEFAULT_WAKEUP_COOLDOWN_MS
      : Math.max(0, Math.min(300_000, parsedCooldown))

    const ok = await updateConfig({
      bananaModel: bananaModel.trim() || DEFAULT_BANANA_MODEL,
      bananaApiBaseUrl: bananaApiBaseUrl.trim() || DEFAULT_BANANA_API_BASE_URL,
      wakeupCooldownMs: cooldown,
      ...(apiKey.trim() !== '' ? { bananaApiKey: apiKey.trim() } : {}),
    })
    if (ok) {
      setApiKey('')
      setSavedMsg(L('已保存运行时配置', 'Runtime config saved'))
      setTimeout(() => { onClose() }, 450)
    }
  }

  return (
    <div
      className="ll-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={L('实验 Live 运行时配置', 'Lab Live Runtime Settings')}
      onClick={ev => {
        if (ev.target === ev.currentTarget) onClose()
      }}
    >
      <div className="ll-modal">
        <div className="ll-modal-head">
          <span>{L('Nano Banana 3 与主 Agent 闭环配置', 'Nano Banana 3 & Agent Loop Settings')}</span>
          <button
            type="button"
            className="ll-btn ll-btn-xs"
            onClick={onClose}
            aria-label={L('关闭', 'Close')}
          >
            ✕
          </button>
        </div>

        <div className="ll-modal-body">
          <label className="ll-field">
            <span className="ll-field-label">
              <span>GEMINI_API_KEY</span>
              <span style={{ color: config?.bananaLiveConfigured ? 'var(--ll-success)' : 'var(--ll-text-tertiary)' }}>
                {config?.bananaLiveConfigured
                  ? L('已配置（仅写入不回显）', 'Configured (write-only)')
                  : L('未配置 · 使用内置高保真预设', 'Unset · Using Preset Assets')}
              </span>
            </span>
            <input
              type="password"
              autoComplete="off"
              className="ll-input"
              value={apiKey}
              onChange={ev => { setApiKey(ev.target.value) }}
              placeholder={L('输入新 Key 以启用 Banana 3 实时抓拍（留空不变）', 'Enter key for live Banana 3 snaps (leave blank to keep)')}
            />
          </label>

          <label className="ll-field">
            <span className="ll-field-label">
              <span>{L('Nano Banana 模型', 'Banana Model')}</span>
            </span>
            <input
              type="text"
              className="ll-input"
              value={bananaModel}
              onChange={ev => { setBananaModel(ev.target.value) }}
              placeholder={DEFAULT_BANANA_MODEL}
            />
          </label>

          <label className="ll-field">
            <span className="ll-field-label">
              <span>{L('API Base URL', 'API Base URL')}</span>
            </span>
            <input
              type="url"
              className="ll-input"
              value={bananaApiBaseUrl}
              onChange={ev => { setBananaApiBaseUrl(ev.target.value) }}
              placeholder={DEFAULT_BANANA_API_BASE_URL}
            />
          </label>

          <label className="ll-field">
            <span className="ll-field-label">
              <span>{L('自动唤醒冷却时间 (ms)', 'Auto-Wakeup Cooldown (ms)')}</span>
              <span style={{ fontFamily: 'var(--ll-font-mono)' }}>{wakeupCooldownMs} ms</span>
            </span>
            <input
              type="number"
              min={0}
              max={300000}
              step={500}
              className="ll-input"
              value={wakeupCooldownMs}
              onChange={ev => { setWakeupCooldownMs(ev.target.value) }}
            />
          </label>

          {savedMsg !== null && (
            <div style={{ fontSize: 11, color: 'var(--ll-success)', fontWeight: 500 }}>
              {savedMsg}
            </div>
          )}
        </div>

        <div className="ll-modal-foot">
          <button type="button" className="ll-btn" onClick={onClose}>
            {L('取消', 'Cancel')}
          </button>
          <button
            type="button"
            className="ll-btn ll-btn-primary"
            disabled={busy}
            onClick={() => { void handleSave() }}
          >
            {busy ? L('保存中…', 'Saving…') : L('保存配置', 'Save')}
          </button>
        </div>
      </div>
    </div>
  )
}
