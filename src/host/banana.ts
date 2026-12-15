import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_BANANA_MODEL, ROUTES } from '../shared/constants.ts'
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

export interface BananaServiceOptions {
  readonly assetsDir?: string
  readonly logger?: BananaLoggerLike
}

export interface BananaCaptureRequest {
  readonly camera: BananaCamera
  readonly focusWell?: string | null
  readonly caption?: string
  readonly prompt?: string
  readonly presetId?: string
  readonly stage?: LabStageId
}

export interface BananaAssetBytes {
  readonly bytes: Buffer
  readonly mimeType: BananaCaptureMimeType
  readonly localPath: string
  readonly filename: string
}

const ASSET_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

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

/**
 * Serves the 6 bundled pre-generated Google Nano Banana 3 wet-lab optical captures
 * with strict asset-id sanitization and path containment checks.
 */
export class Banana3ContentService {
  readonly assetsDir: string

  private readonly presets: readonly BananaPresetEntry[]
  private readonly presetById = new Map<string, BananaPresetEntry>()
  private readonly presetByFilename = new Map<string, BananaPresetEntry>()

  constructor(options: BananaServiceOptions = {}) {
    this.assetsDir = options.assetsDir ?? resolveDefaultAssetsDir()
    this.presets = parseManifestEntries(this.assetsDir, options.logger)
    for (const entry of this.presets) {
      this.presetById.set(entry.id, entry)
      this.presetByFilename.set(entry.filename, entry)
    }
  }

  listPresets(): readonly BananaPresetEntry[] {
    return this.presets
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
      model: DEFAULT_BANANA_MODEL,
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

  /** Resolve the closest bundled Nano Banana 3 optical capture for the given camera/stage. */
  capture(request: BananaCaptureRequest): BananaCapture {
    const preset = this.selectBestPreset({
      presetId: request.presetId,
      camera: request.camera,
      focusWell: request.focusWell,
      stage: request.stage,
    })
    return this.getPresetCapture(preset.id, {
      camera: request.camera,
      focusWell: request.focusWell !== undefined ? request.focusWell : preset.focusWell,
      caption: request.caption,
      prompt: request.prompt,
      stage: request.stage,
    })
  }

  /**
   * Read verified binary image bytes for `/api/lab-live/asset?id=...` and
   * DSH multimodal prompt admission. Rejects path traversal and unknown ids.
   */
  async readAssetBytes(assetId: string): Promise<BananaAssetBytes | null> {
    if (!isValidAssetId(assetId)) return null

    const preset = this.presetById.get(assetId) ?? this.presetByFilename.get(assetId)
    if (!preset) return null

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
}
