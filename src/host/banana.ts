import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_BANANA_API_BASE_URL,
  DEFAULT_BANANA_MODEL,
  PLUGIN_ID,
  ROUTES,
} from '../shared/constants.ts'
import {
  BananaCameraSchema,
  BananaCaptureMimeTypeSchema,
  BananaCaptureSchema,
  type BananaCamera,
  type BananaCapture,
  type BananaCaptureMimeType,
  type LabStageId,
} from '../shared/protocol.ts'

export interface BananaPresetEntry {
  readonly id: string
  readonly filename: string
  readonly mimeType: BananaCaptureMimeType
  readonly camera: BananaCamera
  readonly focusWell: string | null
  readonly width: number
  readonly height: number
  readonly caption: string
  readonly prompt: string
}

export interface BananaLoggerLike {
  info(message: string, ...args: unknown[]): void
  warn(message: string, ...args: unknown[]): void
}

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>

export interface BananaServiceOptions {
  readonly assetsDir?: string
  readonly dataDir?: string
  readonly model?: string
  readonly apiBaseUrl?: string
  readonly apiKey?: string
  readonly timeoutMs?: number
  readonly fetchImpl?: FetchLike
  readonly getEnvApiKey?: () => string | undefined
  readonly logger?: BananaLoggerLike
}

export interface BananaCaptureRequest {
  readonly camera: BananaCamera
  readonly focusWell?: string | null
  readonly prompt?: string
  readonly promptHint?: string
  readonly caption?: string
  readonly aspectRatio?: '16:9' | '4:3' | '1:1'
  readonly forcePresetFallback?: boolean
  readonly presetId?: string
  readonly stage?: LabStageId
  readonly signal?: AbortSignal
}

export interface BananaAssetBytes {
  readonly bytes: Buffer
  readonly mimeType: BananaCaptureMimeType
  readonly localPath: string
  readonly filename: string
}

const ASSET_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const DEFAULT_LIVE_TIMEOUT_MS = 20_000
const DEFAULT_CAPTURES_SUBDIR = 'captures'

const BUILTIN_PRESET_CATALOG: readonly BananaPresetEntry[] = [
  {
    id: 'workstation-overview',
    filename: 'workstation-overview.jpg',
    mimeType: 'image/jpeg',
    camera: 'overhead',
    focusWell: null,
    width: 1344,
    height: 756,
    caption: 'Automated 8-channel robotic liquid-handling workstation overhead calibration view',
    prompt:
      'Photorealistic angled overhead optical camera view of a precision automated biotech liquid-handling robotic gantry workstation inside a cleanroom wet lab with 8-channel pipettor head, tip racks, reagent reservoirs, and 96-well SBS microplate.',
  },
  {
    id: 'plate-dispensing',
    filename: 'plate-dispensing.jpg',
    mimeType: 'image/jpeg',
    camera: 'overhead',
    focusWell: null,
    width: 1344,
    height: 756,
    caption: '96-well ELISA microplate active gradient dispensing capture',
    prompt:
      'Photorealistic macro overhead optical inspection camera view of a transparent 96-well ELISA microplate mid-dispensing with an 8-channel pipette head and clear-to-amber-and-teal reagent gradient.',
  },
  {
    id: 'well-bubble-anomaly',
    filename: 'well-bubble-anomaly.jpg',
    mimeType: 'image/jpeg',
    camera: 'well_closeup',
    focusWell: 'C4',
    width: 1344,
    height: 756,
    caption: 'Well C4 high-magnification QC capture: trapped air bubble & meniscus shortfall',
    prompt:
      'High-magnification optical quality-control camera close-up of a transparent 96-well microplate centered on well C4 showing an air bubble trapped on the liquid meniscus and noticeably lower fill volume compared to adjacent wells.',
  },
  {
    id: 'incubator-telemetry-view',
    filename: 'incubator-telemetry-view.jpg',
    mimeType: 'image/jpeg',
    camera: 'incubator',
    focusWell: null,
    width: 1344,
    height: 756,
    caption: 'Automated CO2 microplate incubator chamber optical telemetry view',
    prompt:
      'Photorealistic interior camera view inside a stainless-steel automated CO2 microplate incubator chamber holding a 96-well assay plate on a heated carrier shelf with cyan optical sensor LEDs.',
  },
  {
    id: 'plate-fluorescence-scan',
    filename: 'plate-fluorescence-scan.jpg',
    mimeType: 'image/jpeg',
    camera: 'plate_scan',
    focusWell: null,
    width: 1344,
    height: 756,
    caption: '96-well ELISA & fluorescence microplate reader dose-response optical scan',
    prompt:
      'High-contrast overhead microplate reader optical imaging capture of a 96-well ELISA and fluorescence assay plate illuminated from below showing a column-wise dose-response fluorescence gradient.',
  },
  {
    id: 'arm-torque-hold',
    filename: 'arm-torque-hold.jpg',
    mimeType: 'image/jpeg',
    camera: 'arm_closeup',
    focusWell: null,
    width: 1344,
    height: 756,
    caption: 'Robotic gantry Z-axis actuator halted in torque safety-stop hold',
    prompt:
      'Close-up industrial camera view of a precision automated liquid-handling robotic arm Z-axis actuator head halted in protective torque safety stop above a 96-tip rack with amber warning ring LED.',
  },
] as const

/** Check whether a raw asset id is strictly safe (no path traversal or separators). */
export function isValidAssetId(assetId: string): boolean {
  if (assetId.length === 0 || assetId.length > 128) return false
  if (assetId.includes('..') || assetId.includes('/') || assetId.includes('\\') || assetId.includes('\0')) {
    return false
  }
  return ASSET_ID_PATTERN.test(assetId)
}

/** Verify a resolved filesystem path remains strictly inside its base directory. */
function isContainedPath(baseDir: string, candidatePath: string): boolean {
  const rel = relative(baseDir, candidatePath)
  return rel.length > 0 && !rel.startsWith('..') && !isAbsolute(rel)
}

function resolveDefaultAssetsDir(): string {
  const moduleDir = dirname(fileURLToPath(import.meta.url))
  const candidates = [
    resolve(moduleDir, '../assets/banana'),
    resolve(moduleDir, '../../assets/banana'),
    resolve(process.cwd(), 'assets/banana'),
  ]
  for (const dir of candidates) {
    if (existsSync(dir)) return dir
  }
  return candidates[1] ?? resolve(process.cwd(), 'assets/banana')
}

function resolveDefaultDataDir(): string {
  return resolve(homedir(), '.dsh', 'plugin-data', PLUGIN_ID)
}

function sanitizeKey(value: string | undefined | null): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function parseManifestEntries(assetsDir: string, logger?: BananaLoggerLike): BananaPresetEntry[] {
  const manifestPath = resolve(assetsDir, 'manifest.json')
  if (!existsSync(manifestPath)) return [...BUILTIN_PRESET_CATALOG]
  try {
    const raw = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      assets?: unknown[]
    }
    if (!Array.isArray(raw.assets) || raw.assets.length === 0) {
      return [...BUILTIN_PRESET_CATALOG]
    }
    const parsed: BananaPresetEntry[] = []
    for (const item of raw.assets) {
      if (typeof item !== 'object' || item === null) continue
      const record = item as Record<string, unknown>
      const id = typeof record.id === 'string' ? record.id : ''
      const filename = typeof record.filename === 'string' ? record.filename : ''
      const cameraResult = BananaCameraSchema.safeParse(record.camera)
      const mimeResult = BananaCaptureMimeTypeSchema.safeParse(record.mimeType ?? 'image/jpeg')
      if (!isValidAssetId(id) || !isValidAssetId(filename) || !cameraResult.success || !mimeResult.success) {
        continue
      }
      const width = typeof record.width === 'number' && Number.isInteger(record.width) && record.width > 0
        ? record.width
        : 1344
      const height = typeof record.height === 'number' && Number.isInteger(record.height) && record.height > 0
        ? record.height
        : 756
      const focusWell = typeof record.focusWell === 'string' ? record.focusWell : null
      const caption = typeof record.caption === 'string' && record.caption.length > 0 ? record.caption : id
      const prompt = typeof record.prompt === 'string' && record.prompt.length > 0 ? record.prompt : caption
      parsed.push({
        id,
        filename,
        mimeType: mimeResult.data,
        camera: cameraResult.data,
        focusWell,
        width,
        height,
        caption,
        prompt,
      })
    }
    return parsed.length > 0 ? parsed : [...BUILTIN_PRESET_CATALOG]
  } catch (error: unknown) {
    logger?.warn(
      'Failed to load Banana 3 manifest from %s, falling back to built-in catalog: %s',
      manifestPath,
      error instanceof Error ? error.message : String(error),
    )
    return [...BUILTIN_PRESET_CATALOG]
  }
}

function defaultDimensionsForAspect(aspectRatio?: '16:9' | '4:3' | '1:1'): { width: number; height: number } {
  switch (aspectRatio) {
    case '4:3':
      return { width: 1280, height: 960 }
    case '1:1':
      return { width: 1024, height: 1024 }
    default:
      return { width: 1344, height: 756 }
  }
}

function sniffImageDimensions(bytes: Buffer, mimeType: BananaCaptureMimeType): { width: number; height: number } | null {
  if (mimeType === 'image/png' && bytes.length >= 24) {
    const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    if (isPng) {
      const width = bytes.readUInt32BE(16)
      const height = bytes.readUInt32BE(20)
      if (width > 0 && height > 0) return { width, height }
    }
  }
  if (mimeType === 'image/jpeg' && bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) break
      const marker = bytes[offset + 1]
      if (marker === undefined) break
      offset += 2
      if (marker === 0xd8 || marker === 0xd9) continue
      const length = bytes.readUInt16BE(offset)
      if (length < 2 || offset + length > bytes.length) break
      const isSof = (marker >= 0xc0 && marker <= 0xc3)
        || (marker >= 0xc5 && marker <= 0xc7)
        || (marker >= 0xc9 && marker <= 0xcb)
        || (marker >= 0xcd && marker <= 0xcf)
      if (isSof && offset + 7 < bytes.length) {
        const height = bytes.readUInt16BE(offset + 3)
        const width = bytes.readUInt16BE(offset + 5)
        if (width > 0 && height > 0) return { width, height }
      }
      offset += length
    }
  }
  return null
}

function buildLivePrompt(request: BananaCaptureRequest): string {
  const custom = request.prompt?.trim() || request.promptHint?.trim()
  if (custom) {
    return `${custom} Crisp photorealistic cleanroom scientific wet-lab optical camera photograph, no watermarks or fake UI overlays.`
  }
  const wellSuffix = request.focusWell ? ` focused clearly on well ${request.focusWell}` : ''
  switch (request.camera) {
    case 'well_closeup':
      return `High-magnification optical quality-control camera close-up of a transparent 96-well ELISA microplate${wellSuffix}, crisp liquid meniscus lighting, authentic biotech machine-vision photography.`
    case 'incubator':
      return 'Photorealistic interior camera view inside a stainless-steel automated CO2 microplate incubator holding a 96-well assay plate with cyan optical sensor LEDs.'
    case 'plate_scan':
      return 'High-contrast overhead microplate reader fluorescence scan of a 96-well ELISA plate illuminated from below showing a column-wise dose-response gradient.'
    case 'arm_closeup':
      return 'Close-up industrial optical camera view of an 8-channel automated liquid-handling robotic gantry Z-axis pipettor head over a 96-tip rack in a biotech cleanroom.'
    case 'overhead':
    default:
      return `Photorealistic overhead optical camera view of an automated 8-channel liquid-handling wet-lab workstation with 96-well microplate${wellSuffix}, sterile tip racks, and reagent troughs.`
  }
}

interface ParsedGeminiInlineResult {
  readonly bytes: Buffer
  readonly mimeType: BananaCaptureMimeType
  readonly captionText?: string
}

function parseGeminiGenerateResponse(json: unknown): ParsedGeminiInlineResult | null {
  if (typeof json !== 'object' || json === null) return null
  const root = json as Record<string, unknown>
  const candidates = Array.isArray(root.candidates) ? root.candidates : []
  let foundBytes: Buffer | undefined
  let foundMime: BananaCaptureMimeType | undefined
  const textParts: string[] = []

  for (const candidate of candidates) {
    if (typeof candidate !== 'object' || candidate === null) continue
    const content = (candidate as Record<string, unknown>).content
    if (typeof content !== 'object' || content === null) continue
    const parts = Array.isArray((content as Record<string, unknown>).parts)
      ? ((content as Record<string, unknown>).parts as unknown[])
      : []
    for (const part of parts) {
      if (typeof part !== 'object' || part === null) continue
      const record = part as Record<string, unknown>
      if (typeof record.text === 'string' && record.text.trim().length > 0) {
        textParts.push(record.text.trim())
      }
      const inline = (record.inlineData ?? record.inline_data) as Record<string, unknown> | undefined
      if (inline && typeof inline === 'object' && !foundBytes) {
        const rawMime = typeof inline.mimeType === 'string'
          ? inline.mimeType
          : typeof inline.mime_type === 'string'
            ? inline.mime_type
            : ''
        const rawData = typeof inline.data === 'string' ? inline.data.trim() : ''
        const mimeParsed = BananaCaptureMimeTypeSchema.safeParse(rawMime)
        if (mimeParsed.success && rawData.length > 0) {
          const decoded = Buffer.from(rawData, 'base64')
          if (decoded.byteLength > 0) {
            foundBytes = decoded
            foundMime = mimeParsed.data
          }
        }
      }
    }
  }

  if (!foundBytes || !foundMime) return null
  const captionText = textParts.join(' ').slice(0, 240).trim()
  return {
    bytes: foundBytes,
    mimeType: foundMime,
    captionText: captionText.length > 0 ? captionText : undefined,
  }
}

interface StoredLiveCapture {
  readonly assetId: string
  readonly localPath: string
  readonly filename: string
  readonly mimeType: BananaCaptureMimeType
}

/**
 * Serves pre-generated Google Nano Banana 3 laboratory captures and supports
 * optional runtime live generation via Gemini's `:generateContent` image API
 * with automatic fallback to the closest pre-generated preset asset.
 */
export class Banana3ContentService {
  readonly assetsDir: string
  readonly capturesDir: string

  private readonly presets: readonly BananaPresetEntry[]
  private readonly presetById = new Map<string, BananaPresetEntry>()
  private readonly presetByFilename = new Map<string, BananaPresetEntry>()
  private readonly liveCaptures = new Map<string, StoredLiveCapture>()

  private model: string
  private apiBaseUrl: string
  private readonly configApiKey: string | undefined
  private runtimeApiKey: string | undefined
  private readonly timeoutMs: number
  private readonly fetchImpl: FetchLike
  private readonly getEnvApiKey: () => string | undefined
  private readonly logger?: BananaLoggerLike

  constructor(options: BananaServiceOptions = {}) {
    this.assetsDir = options.assetsDir ?? resolveDefaultAssetsDir()
    const baseDataDir = options.dataDir ?? resolveDefaultDataDir()
    this.capturesDir = resolve(baseDataDir, DEFAULT_CAPTURES_SUBDIR)
    this.model = options.model?.trim() || DEFAULT_BANANA_MODEL
    this.apiBaseUrl = (options.apiBaseUrl?.trim() || DEFAULT_BANANA_API_BASE_URL).replace(/\/+$/, '')
    this.configApiKey = sanitizeKey(options.apiKey)
    this.timeoutMs = options.timeoutMs ?? DEFAULT_LIVE_TIMEOUT_MS
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init))
    this.getEnvApiKey = options.getEnvApiKey ?? (() => process.env.GEMINI_API_KEY)
    this.logger = options.logger

    this.presets = parseManifestEntries(this.assetsDir, this.logger)
    for (const entry of this.presets) {
      this.presetById.set(entry.id, entry)
      this.presetByFilename.set(entry.filename, entry)
    }
  }

  getModel(): string {
    return this.model
  }

  getApiBaseUrl(): string {
    return this.apiBaseUrl
  }

  /** Whether a live Gemini/Banana 3 API key is configured (never exposes raw key). */
  isLiveConfigured(): boolean {
    return this.resolveApiKey() !== undefined
  }

  setRuntimeApiKey(apiKey: string | null | undefined): void {
    this.runtimeApiKey = sanitizeKey(apiKey)
  }

  updateConfig(patch: { model?: string; apiBaseUrl?: string; apiKey?: string | null }): void {
    if (typeof patch.model === 'string' && patch.model.trim().length > 0) {
      this.model = patch.model.trim()
    }
    if (typeof patch.apiBaseUrl === 'string' && patch.apiBaseUrl.trim().length > 0) {
      this.apiBaseUrl = patch.apiBaseUrl.trim().replace(/\/+$/, '')
    }
    if (patch.apiKey !== undefined) {
      this.setRuntimeApiKey(patch.apiKey)
    }
  }

  listPresets(): readonly BananaPresetEntry[] {
    return this.presets
  }

  private resolveApiKey(): string | undefined {
    return this.runtimeApiKey ?? this.configApiKey ?? sanitizeKey(this.getEnvApiKey())
  }

  private selectBestPreset(request: {
    presetId?: string
    camera?: BananaCamera
    focusWell?: string | null
    stage?: LabStageId
  }): BananaPresetEntry {
    if (request.presetId) {
      const exact = this.presetById.get(request.presetId)
      if (exact) return exact
    }
    if (request.camera === 'well_closeup') {
      return this.presetById.get('well-bubble-anomaly') ?? this.presets[0]!
    }
    if (request.camera === 'incubator') {
      return this.presetById.get('incubator-telemetry-view') ?? this.presets[0]!
    }
    if (request.camera === 'plate_scan') {
      return this.presetById.get('plate-fluorescence-scan') ?? this.presets[0]!
    }
    if (request.camera === 'arm_closeup') {
      return this.presetById.get('arm-torque-hold') ?? this.presets[0]!
    }
    if (request.stage === 'STAGE_2_ASPIRATE_DISPENSE' || request.stage === 'STAGE_3_MIX_TRANSFER') {
      return this.presetById.get('plate-dispensing') ?? this.presets[0]!
    }
    if (request.stage === 'STAGE_4_INCUBATION_TELEMETRY') {
      return this.presetById.get('incubator-telemetry-view') ?? this.presets[0]!
    }
    if (request.stage === 'STAGE_5_PLATE_SCAN' || request.stage === 'COMPLETED') {
      return this.presetById.get('plate-fluorescence-scan') ?? this.presets[0]!
    }
    return this.presetById.get('workstation-overview') ?? this.presets[0]!
  }

  /** Build a `BananaCapture` pointing at a verified pre-generated Nano Banana 3 preset. */
  getPresetCapture(
    presetIdOrCamera: string | BananaCamera,
    overrides?: {
      camera?: BananaCamera
      focusWell?: string | null
      caption?: string
      prompt?: string
      stage?: LabStageId
    },
  ): BananaCapture {
    const byId = this.presetById.get(presetIdOrCamera)
    const preset = byId ?? this.selectBestPreset({
      camera: BananaCameraSchema.safeParse(presetIdOrCamera).success
        ? (presetIdOrCamera as BananaCamera)
        : overrides?.camera,
      focusWell: overrides?.focusWell,
      stage: overrides?.stage,
    })
    const localPath = resolve(this.assetsDir, preset.filename)
    return BananaCaptureSchema.parse({
      assetId: preset.id,
      url: `${ROUTES.asset}?id=${encodeURIComponent(preset.id)}`,
      localPath,
      source: 'banana-preset',
      model: this.model,
      camera: overrides?.camera ?? preset.camera,
      focusWell: overrides?.focusWell !== undefined ? overrides.focusWell : preset.focusWell,
      caption: overrides?.caption?.trim() || preset.caption,
      prompt: overrides?.prompt?.trim() || preset.prompt,
      width: preset.width,
      height: preset.height,
      mimeType: preset.mimeType,
      capturedAt: new Date().toISOString(),
    })
  }

  /**
   * Capture a live Nano Banana 3 image via Google Generative Language API when configured,
   * falling back seamlessly to the closest pre-generated Nano Banana asset on missing key or error.
   */
  async capture(request: BananaCaptureRequest): Promise<BananaCapture> {
    const fallbackPreset = this.selectBestPreset({
      presetId: request.presetId,
      camera: request.camera,
      focusWell: request.focusWell,
      stage: request.stage,
    })

    const fallback = (): BananaCapture =>
      this.getPresetCapture(fallbackPreset.id, {
        camera: request.camera,
        focusWell: request.focusWell !== undefined ? request.focusWell : fallbackPreset.focusWell,
        caption: request.caption,
        prompt: request.prompt ?? request.promptHint,
        stage: request.stage,
      })

    const apiKey = this.resolveApiKey()
    if (request.forcePresetFallback === true || apiKey === undefined) {
      return fallback()
    }

    const prompt = buildLivePrompt(request)
    const endpoint = `${this.apiBaseUrl}/models/${encodeURIComponent(this.model)}:generateContent`
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs)
    const signal = request.signal ? AbortSignal.any([request.signal, timeoutSignal]) : timeoutSignal

    try {
      const response = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [{ text: prompt }],
            },
          ],
          generationConfig: {
            responseModalities: ['TEXT', 'IMAGE'],
          },
        }),
        signal,
      })

      if (!response.ok) {
        this.logger?.warn(
          'Banana 3 live capture HTTP %d for model %s; falling back to preset "%s"',
          response.status,
          this.model,
          fallbackPreset.id,
        )
        return fallback()
      }

      const json: unknown = await response.json()
      const parsed = parseGeminiGenerateResponse(json)
      if (!parsed) {
        this.logger?.warn(
          'Banana 3 live capture returned no inlineData image; falling back to preset "%s"',
          fallbackPreset.id,
        )
        return fallback()
      }

      const ext = parsed.mimeType === 'image/png' ? 'png' : 'jpg'
      const suffix = randomBytes(4).toString('hex')
      const assetId = `live-${request.camera}-${Date.now()}-${suffix}`
      const filename = `${assetId}.${ext}`
      await mkdir(this.capturesDir, { recursive: true })
      const localPath = resolve(this.capturesDir, filename)
      if (!isContainedPath(this.capturesDir, localPath)) {
        return fallback()
      }
      await writeFile(localPath, parsed.bytes)

      this.liveCaptures.set(assetId, {
        assetId,
        localPath,
        filename,
        mimeType: parsed.mimeType,
      })

      const dims = sniffImageDimensions(parsed.bytes, parsed.mimeType)
        ?? defaultDimensionsForAspect(request.aspectRatio)

      return BananaCaptureSchema.parse({
        assetId,
        url: `${ROUTES.asset}?id=${encodeURIComponent(assetId)}`,
        localPath,
        source: 'banana-live',
        model: this.model,
        camera: request.camera,
        focusWell: request.focusWell ?? null,
        caption: request.caption?.trim() || parsed.captionText || fallbackPreset.caption,
        prompt,
        width: dims.width,
        height: dims.height,
        mimeType: parsed.mimeType,
        capturedAt: new Date().toISOString(),
      })
    } catch (error: unknown) {
      this.logger?.warn(
        'Banana 3 live capture failed (%s); falling back to preset "%s"',
        error instanceof Error ? error.message : String(error),
        fallbackPreset.id,
      )
      return fallback()
    }
  }

  /**
   * Read verified binary image bytes for `/api/lab-live/asset?id=...` and
   * DSH multimodal prompt admission. Rejects path traversal and unknown ids.
   */
  async readAssetBytes(assetId: string): Promise<BananaAssetBytes | null> {
    if (!isValidAssetId(assetId)) return null

    const preset = this.presetById.get(assetId) ?? this.presetByFilename.get(assetId)
    if (preset) {
      const localPath = resolve(this.assetsDir, preset.filename)
      if (!isContainedPath(this.assetsDir, localPath)) return null
      try {
        const bytes = await readFile(localPath)
        return {
          bytes,
          mimeType: preset.mimeType,
          localPath,
          filename: preset.filename,
        }
      } catch {
        return null
      }
    }

    const live = this.liveCaptures.get(assetId)
    if (live) {
      if (!isContainedPath(this.capturesDir, live.localPath)) return null
      try {
        const bytes = await readFile(live.localPath)
        return {
          bytes,
          mimeType: live.mimeType,
          localPath: live.localPath,
          filename: live.filename,
        }
      } catch {
        return null
      }
    }

    // Fallback disk lookup in capturesDir for persisted live captures across restarts.
    const candidates: readonly { filename: string; mimeType: BananaCaptureMimeType }[] = assetId.endsWith('.png')
      ? [{ filename: assetId, mimeType: 'image/png' }]
      : assetId.endsWith('.jpg') || assetId.endsWith('.jpeg')
        ? [{ filename: assetId, mimeType: 'image/jpeg' }]
        : [
            { filename: `${assetId}.jpg`, mimeType: 'image/jpeg' },
            { filename: `${assetId}.png`, mimeType: 'image/png' },
          ]

    for (const candidate of candidates) {
      const localPath = resolve(this.capturesDir, candidate.filename)
      if (!isContainedPath(this.capturesDir, localPath)) continue
      try {
        const bytes = await readFile(localPath)
        return {
          bytes,
          mimeType: candidate.mimeType,
          localPath,
          filename: candidate.filename,
        }
      } catch {
        // Continue probing next extension.
      }
    }

    return null
  }
}
