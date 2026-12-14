/**
 * Flagship High-Craft Three.js Wet-Lab Digital Twin for @transo/transo-lab-live.
 *
 * Renders an authentic cleanroom 8-channel automated liquid-handling workstation:
 * - Procedural PMREMGenerator studio cleanroom lighting + dynamic DSH dark/light sync
 * - Machined anodized deck plate, dual 96-tip racks, dual reagent troughs
 * - Physical 96-well SBS microplate (8x12) with per-well dynamic liquid columns, menisci,
 *   colorimetric/fluorescence glow, and pulsing anomalous well QC laser beacon (e.g. C4)
 * - Brushed stainless CO2 thermal incubator with live OLED CanvasTexture readout & thermal strip
 * - Optical fluorescence scanner bridge sweeping a cyan laser curtain during STAGE_5_PLATE_SCAN
 * - Back-rail in-world Google Nano Banana 3 Optical QC Monitor loading live capture textures
 * - Articulated gantry robotic arm with 8-channel pipettor, pumping plungers, RGB status collar,
 *   and critically-damped motion tracking live TCP / well targets
 * - Curved optical fiber conduit launching luminous Real-World JSON packets toward the Left Main Agent
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ACESFilmicToneMapping,
  AmbientLight,
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Float32BufferAttribute,
  FogExp2,
  GridHelper,
  Group,
  InstancedMesh,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  PCFSoftShadowMap,
  PMREMGenerator,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Points,
  PointsMaterial,
  SRGBColorSpace,
  Scene,
  SphereGeometry,
  SpotLight,
  TextureLoader,
  TorusGeometry,
  TubeGeometry,
  Vector3,
  WebGLRenderer,
  type Texture,
} from 'three'
import { WELL_COLS, WELL_ROWS } from '../shared/constants.ts'
import type { LabWorldSnapshot, WellState } from '../shared/protocol.ts'
import { armStateLabel, L } from './i18n.ts'
import type { EventConduitPulse } from './store.ts'

export type CameraPresetId = 'iso' | 'plate' | 'c4' | 'incubator'

export interface LabScene3DProps {
  readonly snapshot: LabWorldSnapshot | null
  readonly lastPulse: EventConduitPulse | null
  readonly connected: boolean
}

interface SphericalPose {
  theta: number
  phi: number
  radius: number
  targetX: number
  targetY: number
  targetZ: number
}

const PLATE_CENTER_X = 0.55
const PLATE_CENTER_Z = 0.15
const WELL_PITCH_X = 0.36
const WELL_PITCH_Z = 0.34
const PLATE_TOP_Y = 0.36

function wellWorldPosition(rowIdx: number, colIdx: number): { x: number; z: number } {
  const x = PLATE_CENTER_X + (colIdx - 5.5) * WELL_PITCH_X
  const z = PLATE_CENTER_Z + (rowIdx - 3.5) * WELL_PITCH_Z
  return { x, z }
}

function parseWellId(wellId: string | null | undefined): { rowIdx: number; colIdx: number } | null {
  if (wellId === undefined || wellId === null || wellId.length < 2) return null
  const rowChar = wellId.charAt(0).toUpperCase()
  const rowIdx = (WELL_ROWS as readonly string[]).indexOf(rowChar)
  const colNum = Number.parseInt(wellId.slice(1), 10)
  if (rowIdx < 0 || Number.isNaN(colNum) || colNum < 1 || colNum > WELL_COLS.length) return null
  return { rowIdx, colIdx: colNum - 1 }
}

function detectDarkTheme(): boolean {
  if (typeof document === 'undefined') return true
  const root = document.documentElement
  const body = document.body
  return (
    root.classList.contains('dark') ||
    body.classList.contains('dark') ||
    root.hasAttribute('data-ds-dark-theme') ||
    body.hasAttribute('data-ds-dark-theme') ||
    root.getAttribute('data-theme') === 'dark' ||
    body.getAttribute('data-theme') === 'dark'
  )
}

function getCameraPresetPose(preset: CameraPresetId, focusWellId: string | null): SphericalPose {
  if (preset === 'plate') {
    return {
      theta: 0.04,
      phi: 0.32,
      radius: 7.4,
      targetX: PLATE_CENTER_X,
      targetY: 0.25,
      targetZ: PLATE_CENTER_Z,
    }
  }
  if (preset === 'c4') {
    const parsed = parseWellId(focusWellId) ?? { rowIdx: 2, colIdx: 3 } // default C4
    const pos = wellWorldPosition(parsed.rowIdx, parsed.colIdx)
    return {
      theta: 0.42,
      phi: 0.72,
      radius: 3.15,
      targetX: pos.x,
      targetY: 0.45,
      targetZ: pos.z,
    }
  }
  if (preset === 'incubator') {
    return {
      theta: -0.58,
      phi: 1.02,
      radius: 6.4,
      targetX: 4.55,
      targetY: 1.1,
      targetZ: -0.05,
    }
  }
  return {
    theta: 0.26,
    phi: 0.94,
    radius: 13.6,
    targetX: 0.05,
    targetY: 1.05,
    targetZ: -0.15,
  }
}

function createCleanroomEnvTexture(renderer: WebGLRenderer, dark: boolean): Texture {
  const envScene = new Scene()
  envScene.background = new Color(dark ? 0x0b1526 : 0xdde7f3)

  const softboxMat = new MeshBasicMaterial({ color: dark ? 0xdff2ff : 0xffffff, side: DoubleSide })
  const cyanStripMat = new MeshBasicMaterial({ color: dark ? 0x38bdf8 : 0x7dd3fc, side: DoubleSide })
  const warmAccentMat = new MeshBasicMaterial({ color: dark ? 0x3b82f6 : 0xf1f5f9, side: DoubleSide })

  const overhead1 = new Mesh(new PlaneGeometry(18, 4.5), softboxMat)
  overhead1.position.set(0, 10, -2)
  overhead1.rotation.x = Math.PI / 2
  envScene.add(overhead1)

  const overhead2 = new Mesh(new PlaneGeometry(14, 3.2), softboxMat)
  overhead2.position.set(0, 10, 4.5)
  overhead2.rotation.x = Math.PI / 2
  envScene.add(overhead2)

  const leftStrip = new Mesh(new PlaneGeometry(2.4, 12), cyanStripMat)
  leftStrip.position.set(-12, 4, 0)
  leftStrip.rotation.y = Math.PI / 2
  envScene.add(leftStrip)

  const rightPanel = new Mesh(new PlaneGeometry(6, 8), warmAccentMat)
  rightPanel.position.set(12, 4, 1)
  rightPanel.rotation.y = -Math.PI / 2
  envScene.add(rightPanel)

  const pmrem = new PMREMGenerator(renderer)
  pmrem.compileEquirectangularShader()
  const rt = pmrem.fromScene(envScene, 0.035)
  pmrem.dispose()

  overhead1.geometry.dispose()
  overhead2.geometry.dispose()
  leftStrip.geometry.dispose()
  rightPanel.geometry.dispose()
  softboxMat.dispose()
  cyanStripMat.dispose()
  warmAccentMat.dispose()

  return rt.texture
}

function createIncubatorDisplayTexture(): {
  texture: CanvasTexture
  draw: (tempC: number, targetC: number, co2Pct: number, drift: boolean) => void
} {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 128
  const ctx = canvas.getContext('2d')
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace

  let lastKey = ''
  const draw = (tempC: number, targetC: number, co2Pct: number, drift: boolean): void => {
    const key = `${tempC.toFixed(1)}|${targetC.toFixed(1)}|${co2Pct.toFixed(1)}|${drift ? '1' : '0'}`
    if (key === lastKey || ctx === null) return
    lastKey = key

    ctx.fillStyle = drift ? '#2a0b11' : '#061322'
    ctx.fillRect(0, 0, 256, 128)

    ctx.strokeStyle = drift ? '#f87171' : '#22d3ee'
    ctx.lineWidth = 3
    ctx.strokeRect(4, 4, 248, 120)

    ctx.fillStyle = drift ? '#fca5a5' : '#67e8f9'
    ctx.font = '600 16px ui-monospace, Menlo, monospace'
    ctx.fillText(drift ? 'CO2 INCUBATOR · DRIFT!' : 'CO2 INCUBATOR · PID', 14, 26)

    ctx.fillStyle = drift ? '#fecaca' : '#f8fafc'
    ctx.font = '700 38px ui-monospace, Menlo, monospace'
    ctx.fillText(`${tempC.toFixed(1)}°C`, 14, 72)

    ctx.fillStyle = '#94a3b8'
    ctx.font = '500 16px ui-monospace, Menlo, monospace'
    ctx.fillText(`SET ${targetC.toFixed(1)}°C   CO2 ${co2Pct.toFixed(1)}%`, 14, 108)

    texture.needsUpdate = true
  }

  draw(37.0, 37.0, 5.0, false)
  return { texture, draw }
}

function createFallbackMonitorTexture(): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 288
  const ctx = canvas.getContext('2d')
  if (ctx !== null) {
    ctx.fillStyle = '#071120'
    ctx.fillRect(0, 0, 512, 288)
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.22)'
    ctx.lineWidth = 1
    for (let x = 32; x < 512; x += 32) {
      ctx.beginPath()
      ctx.moveTo(x, 0)
      ctx.lineTo(x, 288)
      ctx.stroke()
    }
    for (let y = 32; y < 288; y += 32) {
      ctx.beginPath()
      ctx.moveTo(0, y)
      ctx.lineTo(512, y)
      ctx.stroke()
    }
    ctx.fillStyle = '#22d3ee'
    ctx.font = '600 18px ui-monospace, Menlo, monospace'
    ctx.fillText('NANO BANANA 3 · OPTICAL QC FEED', 86, 138)
    ctx.fillStyle = '#94a3b8'
    ctx.font = '400 14px ui-monospace, Menlo, monospace'
    ctx.fillText('Awaiting live workstation camera frame...', 104, 166)
  }
  const tex = new CanvasTexture(canvas)
  tex.colorSpace = SRGBColorSpace
  return tex
}

function createPlateLabelTexture(): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 360
  const ctx = canvas.getContext('2d')
  if (ctx !== null) {
    ctx.clearRect(0, 0, 512, 360)
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)'
    ctx.lineWidth = 2
    ctx.strokeRect(8, 8, 496, 344)

    ctx.fillStyle = '#94a3b8'
    ctx.font = '700 16px ui-monospace, Menlo, monospace'
    ctx.textAlign = 'center'
    for (let c = 0; c < 12; c += 1) {
      const x = 52 + c * 37.2
      ctx.fillText(String(c + 1), x, 26)
    }
    ctx.textAlign = 'left'
    for (let r = 0; r < 8; r += 1) {
      const y = 62 + r * 37.2
      ctx.fillText(WELL_ROWS[r] ?? '', 14, y)
    }
  }
  const tex = new CanvasTexture(canvas)
  tex.colorSpace = SRGBColorSpace
  return tex
}

interface ConduitPacket {
  mesh: Mesh
  mat: MeshBasicMaterial
  t: number
  speed: number
  active: boolean
  baseScale: number
}

export function LabScene3D({ snapshot, lastPulse, connected }: LabScene3DProps): ReactNode {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const snapshotRef = useRef<LabWorldSnapshot | null>(snapshot)
  snapshotRef.current = snapshot

  const lastPulseRef = useRef<EventConduitPulse | null>(lastPulse)
  lastPulseRef.current = lastPulse

  const [preset, setPreset] = useState<CameraPresetId>('iso')
  const [webglError, setWebglError] = useState<string | null>(null)
  const [fps, setFps] = useState<number>(60)

  const cameraGoalRef = useRef<SphericalPose>(getCameraPresetPose('iso', null))

  const selectPreset = (next: CameraPresetId): void => {
    setPreset(next)
    const activeWell =
      snapshotRef.current?.alerts.find(a => a.active && a.well !== null)?.well ??
      snapshotRef.current?.wells.find(w => w.status === 'bubble_alert' || w.status === 'shortfall_alert')?.id ??
      'C4'
    cameraGoalRef.current = getCameraPresetPose(next, activeWell)
  }

  useEffect(() => {
    const container = hostRef.current
    if (container === null) return

    let renderer: WebGLRenderer
    try {
      renderer = new WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      })
    } catch (err) {
      setWebglError(err instanceof Error ? err.message : 'WebGL unavailable')
      return
    }

    const width = Math.max(container.clientWidth, 320)
    const height = Math.max(container.clientHeight, 200)

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setSize(width, height)
    renderer.outputColorSpace = SRGBColorSpace
    renderer.toneMapping = ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.15
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = PCFSoftShadowMap
    renderer.domElement.style.display = 'block'
    renderer.domElement.style.width = '100%'
    renderer.domElement.style.height = '100%'
    container.innerHTML = ''
    container.appendChild(renderer.domElement)

    const scene = new Scene()
    const camera = new PerspectiveCamera(37, width / height, 0.1, 120)

    let disposed = false
    let currentAspect = width / height
    let currentDark = detectDarkTheme()
    let envTex = createCleanroomEnvTexture(renderer, currentDark)
    scene.environment = envTex

    // Track disposable resources for clean unmount
    const geometries: BufferGeometry[] = []
    const materials: (MeshStandardMaterial | MeshPhysicalMaterial | MeshBasicMaterial | PointsMaterial)[] = []
    const textures: Texture[] = []
    const trackGeo = <T extends BufferGeometry>(g: T): T => {
      geometries.push(g)
      return g
    }
    const trackMat = <
      T extends MeshStandardMaterial | MeshPhysicalMaterial | MeshBasicMaterial | PointsMaterial,
    >(
      m: T,
    ): T => {
      materials.push(m)
      return m
    }

    // -------------------------------------------------------------------------
    // Lights
    // -------------------------------------------------------------------------
    const ambientLight = new AmbientLight(0xcfe2ff, 0.52)
    scene.add(ambientLight)

    const keyLight = new DirectionalLight(0xffffff, 1.85)
    keyLight.position.set(6.5, 11.5, 7.5)
    keyLight.castShadow = true
    keyLight.shadow.mapSize.set(1024, 1024)
    keyLight.shadow.camera.near = 2
    keyLight.shadow.camera.far = 32
    keyLight.shadow.camera.left = -9
    keyLight.shadow.camera.right = 9
    keyLight.shadow.camera.top = 7
    keyLight.shadow.camera.bottom = -7
    keyLight.shadow.bias = -0.0006
    scene.add(keyLight)

    const rimLight = new DirectionalLight(0x38bdf8, 0.85)
    rimLight.position.set(-8.5, 6.5, -6.0)
    scene.add(rimLight)

    const plateSpot = new SpotLight(0xe0f2fe, 2.2, 16, Math.PI / 4, 0.45, 1.2)
    plateSpot.position.set(PLATE_CENTER_X, 6.2, PLATE_CENTER_Z + 0.6)
    plateSpot.target.position.set(PLATE_CENTER_X, 0.2, PLATE_CENTER_Z)
    scene.add(plateSpot)
    scene.add(plateSpot.target)

    const armAccentLight = new PointLight(0x22d3ee, 1.1, 5.5, 1.8)
    armAccentLight.position.set(0, 2.5, 0)
    scene.add(armAccentLight)

    // -------------------------------------------------------------------------
    // Cleanroom Bench Floor & Grid
    // -------------------------------------------------------------------------
    const floorMat = trackMat(
      new MeshStandardMaterial({ color: 0x0b1322, roughness: 0.72, metalness: 0.18 }),
    )
    const floorMesh = new Mesh(trackGeo(new PlaneGeometry(54, 42)), floorMat)
    floorMesh.rotation.x = -Math.PI / 2
    floorMesh.position.y = -0.44
    floorMesh.receiveShadow = true
    scene.add(floorMesh)

    const gridDark = new GridHelper(26, 26, 0x1e3a5f, 0x132238)
    gridDark.position.y = -0.43
    scene.add(gridDark)

    const gridLight = new GridHelper(26, 26, 0x94a3b8, 0xcbd5e1)
    gridLight.position.y = -0.43
    scene.add(gridLight)

    // -------------------------------------------------------------------------
    // Machined Anodized Workstation Deck Plate
    // -------------------------------------------------------------------------
    const deckMat = trackMat(
      new MeshStandardMaterial({ color: 0x162234, roughness: 0.36, metalness: 0.74 }),
    )
    const deckRimMat = trackMat(
      new MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.22, metalness: 0.9 }),
    )
    const deckPlate = new Mesh(trackGeo(new BoxGeometry(14.0, 0.42, 8.2)), deckMat)
    deckPlate.position.set(0.25, -0.21, -0.1)
    deckPlate.receiveShadow = true
    deckPlate.castShadow = true
    scene.add(deckPlate)

    // Chamfered brushed metallic perimeter bevel bars
    const frontRim = new Mesh(trackGeo(new BoxGeometry(14.1, 0.08, 0.12)), deckRimMat)
    frontRim.position.set(0.25, 0.0, 4.0)
    scene.add(frontRim)

    const ledStripMat = trackMat(new MeshBasicMaterial({ color: 0x22d3ee }))
    const frontLed = new Mesh(trackGeo(new BoxGeometry(13.5, 0.025, 0.03)), ledStripMat)
    frontLed.position.set(0.25, 0.045, 3.98)
    scene.add(frontLed)

    // Subtle zone frame inlays on deck
    const zoneFrameMat = trackMat(
      new MeshStandardMaterial({ color: 0x22334a, roughness: 0.48, metalness: 0.6 }),
    )
    const plateNest = new Mesh(trackGeo(new BoxGeometry(5.15, 0.06, 3.65)), zoneFrameMat)
    plateNest.position.set(PLATE_CENTER_X, 0.03, PLATE_CENTER_Z)
    plateNest.receiveShadow = true
    scene.add(plateNest)

    // -------------------------------------------------------------------------
    // Left Zone: Dual 96-Tip Racks (InstancedMesh) + Dual Reagent Reservoirs
    // -------------------------------------------------------------------------
    const rackHousingMat = trackMat(
      new MeshStandardMaterial({ color: 0x1e3a5f, roughness: 0.35, metalness: 0.42 }),
    )
    const rackLidMat = trackMat(
      new MeshStandardMaterial({ color: 0x334155, roughness: 0.28, metalness: 0.65 }),
    )

    const rackPositions = [
      { x: -4.85, z: -1.35 },
      { x: -4.85, z: 1.45 },
    ]
    const tipGeo = trackGeo(new CylinderGeometry(0.022, 0.056, 0.42, 8))
    const tipMat = trackMat(
      new MeshPhysicalMaterial({
        color: 0xe0f2fe,
        roughness: 0.16,
        metalness: 0.05,
        transmission: 0.35,
        transparent: true,
        opacity: 0.88,
        clearcoat: 0.8,
      }),
    )
    const totalTips = 96 * 2
    const tipInstanced = new InstancedMesh(tipGeo, tipMat, totalTips)
    tipInstanced.castShadow = false
    tipInstanced.receiveShadow = true

    const dummy = new Object3D()
    const tipColor = new Color()
    let tipIdx = 0
    for (let rIdx = 0; rIdx < rackPositions.length; rIdx += 1) {
      const rp = rackPositions[rIdx]!
      const rackBase = new Mesh(trackGeo(new BoxGeometry(2.35, 0.36, 1.78)), rackHousingMat)
      rackBase.position.set(rp.x, 0.18, rp.z)
      rackBase.castShadow = true
      rackBase.receiveShadow = true
      scene.add(rackBase)

      const rackTop = new Mesh(trackGeo(new BoxGeometry(2.26, 0.04, 1.68)), rackLidMat)
      rackTop.position.set(rp.x, 0.38, rp.z)
      scene.add(rackTop)

      for (let row = 0; row < 8; row += 1) {
        for (let col = 0; col < 12; col += 1) {
          const tx = rp.x + (col - 5.5) * 0.175
          const tz = rp.z + (row - 3.5) * 0.185
          dummy.position.set(tx, 0.56, tz)
          dummy.scale.set(1, 1, 1)
          dummy.updateMatrix()
          tipInstanced.setMatrixAt(tipIdx, dummy.matrix)
          tipColor.setHex(rIdx === 0 ? 0xdbeafe : 0xcffafe)
          tipInstanced.setColorAt(tipIdx, tipColor)
          tipIdx += 1
        }
      }
    }
    tipInstanced.instanceMatrix.needsUpdate = true
    if (tipInstanced.instanceColor !== null) tipInstanced.instanceColor.needsUpdate = true
    scene.add(tipInstanced)

    // Dual Reagent Reservoirs (Cyan Buffer + Amber Assay Substrate)
    const troughGlassMat = trackMat(
      new MeshPhysicalMaterial({
        color: 0xe2e8f0,
        roughness: 0.12,
        metalness: 0.06,
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
        transparent: true,
        opacity: 0.52,
      }),
    )
    const cyanFluidMat = trackMat(
      new MeshPhysicalMaterial({
        color: 0x06b6d4,
        emissive: 0x0891b2,
        emissiveIntensity: 0.35,
        roughness: 0.08,
        metalness: 0.05,
        clearcoat: 1.0,
        transparent: true,
        opacity: 0.86,
      }),
    )
    const amberFluidMat = trackMat(
      new MeshPhysicalMaterial({
        color: 0xf59e0b,
        emissive: 0xb45309,
        emissiveIntensity: 0.28,
        roughness: 0.08,
        metalness: 0.05,
        clearcoat: 1.0,
        transparent: true,
        opacity: 0.88,
      }),
    )

    const cyanTroughShell = new Mesh(trackGeo(new BoxGeometry(1.18, 0.48, 2.35)), troughGlassMat)
    cyanTroughShell.position.set(-2.72, 0.24, -1.32)
    cyanTroughShell.castShadow = true
    scene.add(cyanTroughShell)

    const cyanLiquid = new Mesh(trackGeo(new BoxGeometry(1.06, 0.3, 2.2)), cyanFluidMat)
    cyanLiquid.position.set(-2.72, 0.19, -1.32)
    scene.add(cyanLiquid)

    const amberTroughShell = new Mesh(trackGeo(new BoxGeometry(1.18, 0.48, 2.35)), troughGlassMat)
    amberTroughShell.position.set(-2.72, 0.24, 1.38)
    amberTroughShell.castShadow = true
    scene.add(amberTroughShell)

    const amberLiquid = new Mesh(trackGeo(new BoxGeometry(1.06, 0.28, 2.2)), amberFluidMat)
    amberLiquid.position.set(-2.72, 0.18, 1.38)
    scene.add(amberLiquid)

    // -------------------------------------------------------------------------
    // Center Zone: Physical 96-Well SBS Microplate (8x12 = 96 Wells)
    // -------------------------------------------------------------------------
    const plateGroup = new Group()
    scene.add(plateGroup)

    const plateSkirtMat = trackMat(
      new MeshPhysicalMaterial({
        color: 0xdbeafe,
        roughness: 0.1,
        metalness: 0.04,
        clearcoat: 1.0,
        clearcoatRoughness: 0.05,
        transparent: true,
        opacity: 0.44,
      }),
    )
    const plateBase = new Mesh(trackGeo(new BoxGeometry(4.82, 0.34, 3.28)), plateSkirtMat)
    plateBase.position.set(PLATE_CENTER_X, 0.21, PLATE_CENTER_Z)
    plateBase.castShadow = true
    plateBase.receiveShadow = true
    plateGroup.add(plateBase)

    const plateLabelTex = createPlateLabelTexture()
    textures.push(plateLabelTex)
    const plateLabelMat = trackMat(
      new MeshBasicMaterial({ map: plateLabelTex, transparent: true, opacity: 0.85, depthWrite: false }),
    )
    const plateLabelPlane = new Mesh(trackGeo(new PlaneGeometry(4.78, 3.24)), plateLabelMat)
    plateLabelPlane.rotation.x = -Math.PI / 2
    plateLabelPlane.position.set(PLATE_CENTER_X, 0.386, PLATE_CENTER_Z)
    plateGroup.add(plateLabelPlane)

    // Shared geometries for the 96 physical wells
    const wellSleeveGeo = trackGeo(new CylinderGeometry(0.132, 0.118, 0.29, 16, 1, true))
    const wellSleeveMat = trackMat(
      new MeshPhysicalMaterial({
        color: 0xe2e8f0,
        roughness: 0.12,
        metalness: 0.05,
        transparent: true,
        opacity: 0.36,
        side: DoubleSide,
      }),
    )
    const liquidGeo = trackGeo(new CylinderGeometry(0.114, 0.104, 0.24, 16))
    const meniscusGeo = trackGeo(new TorusGeometry(0.104, 0.012, 8, 20))

    interface WellVisual {
      readonly id: string
      readonly x: number
      readonly z: number
      readonly liquidMesh: Mesh
      readonly liquidMat: MeshPhysicalMaterial
      readonly meniscusMesh: Mesh
      readonly meniscusMat: MeshBasicMaterial
      currentFill: number
      targetFill: number
    }

    const wellVisuals = new Map<string, WellVisual>()
    for (let r = 0; r < WELL_ROWS.length; r += 1) {
      for (let c = 0; c < WELL_COLS.length; c += 1) {
        const id = `${WELL_ROWS[r]!}${String(WELL_COLS[c]!)}`
        const pos = wellWorldPosition(r, c)

        const sleeve = new Mesh(wellSleeveGeo, wellSleeveMat)
        sleeve.position.set(pos.x, 0.24, pos.z)
        plateGroup.add(sleeve)

        const liquidMat = trackMat(
          new MeshPhysicalMaterial({
            color: 0x38bdf8,
            emissive: 0x0284c7,
            emissiveIntensity: 0.1,
            roughness: 0.12,
            metalness: 0.05,
            clearcoat: 1.0,
            transparent: true,
            opacity: 0.88,
          }),
        )
        const liquidMesh = new Mesh(liquidGeo, liquidMat)
        liquidMesh.position.set(pos.x, 0.14, pos.z)
        liquidMesh.scale.set(1, 0.04, 1)
        liquidMesh.visible = false
        plateGroup.add(liquidMesh)

        const meniscusMat = trackMat(
          new MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.6 }),
        )
        const meniscusMesh = new Mesh(meniscusGeo, meniscusMat)
        meniscusMesh.rotation.x = Math.PI / 2
        meniscusMesh.position.set(pos.x, 0.15, pos.z)
        meniscusMesh.visible = false
        plateGroup.add(meniscusMesh)

        wellVisuals.set(id, {
          id,
          x: pos.x,
          z: pos.z,
          liquidMesh,
          liquidMat,
          meniscusMesh,
          meniscusMat,
          currentFill: 0,
          targetFill: 0,
        })
      }
    }

    // Anomalous Well Optical QC Beacon (Pulsing Torus Halo + Bubble + Vertical Laser)
    const anomalyGroup = new Group()
    anomalyGroup.visible = false
    scene.add(anomalyGroup)

    const anomalyHaloMat = trackMat(
      new MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.92 }),
    )
    const anomalyHalo = new Mesh(trackGeo(new TorusGeometry(0.19, 0.028, 12, 32)), anomalyHaloMat)
    anomalyHalo.rotation.x = Math.PI / 2
    anomalyHalo.position.y = PLATE_TOP_Y + 0.06
    anomalyGroup.add(anomalyHalo)

    const anomalyOuterRingMat = trackMat(
      new MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.55 }),
    )
    const anomalyOuterRing = new Mesh(
      trackGeo(new TorusGeometry(0.29, 0.016, 10, 32)),
      anomalyOuterRingMat,
    )
    anomalyOuterRing.rotation.x = Math.PI / 2
    anomalyOuterRing.position.y = PLATE_TOP_Y + 0.14
    anomalyGroup.add(anomalyOuterRing)

    const anomalyBeaconMat = trackMat(
      new MeshBasicMaterial({
        color: 0xfb923c,
        transparent: true,
        opacity: 0.24,
        side: DoubleSide,
        depthWrite: false,
      }),
    )
    const anomalyBeacon = new Mesh(
      trackGeo(new CylinderGeometry(0.04, 0.16, 2.35, 18, 1, true)),
      anomalyBeaconMat,
    )
    anomalyBeacon.position.y = PLATE_TOP_Y + 1.2
    anomalyGroup.add(anomalyBeacon)

    const bubbleMat = trackMat(
      new MeshPhysicalMaterial({
        color: 0xfef3c7,
        emissive: 0xf59e0b,
        emissiveIntensity: 0.45,
        roughness: 0.05,
        clearcoat: 1.0,
        transparent: true,
        opacity: 0.85,
      }),
    )
    const trappedBubble = new Mesh(trackGeo(new SphereGeometry(0.055, 16, 16)), bubbleMat)
    trappedBubble.position.set(0.02, PLATE_TOP_Y - 0.08, -0.01)
    anomalyGroup.add(trappedBubble)

    // -------------------------------------------------------------------------
    // Right Zone: CO2 Thermal Incubator Module + Optical Fluorescence Scanner Bridge
    // -------------------------------------------------------------------------
    const incubatorGroup = new Group()
    incubatorGroup.position.set(4.88, 0, -0.05)
    scene.add(incubatorGroup)

    const brushedSteelMat = trackMat(
      new MeshStandardMaterial({ color: 0x64748b, roughness: 0.28, metalness: 0.86 }),
    )
    const darkHousingMat = trackMat(
      new MeshStandardMaterial({ color: 0x1e293b, roughness: 0.42, metalness: 0.62 }),
    )

    const incBody = new Mesh(trackGeo(new BoxGeometry(2.55, 2.15, 3.65)), brushedSteelMat)
    incBody.position.set(0, 1.08, 0)
    incBody.castShadow = true
    incBody.receiveShadow = true
    incubatorGroup.add(incBody)

    const incFrontBezel = new Mesh(trackGeo(new BoxGeometry(0.16, 1.85, 3.32)), darkHousingMat)
    incFrontBezel.position.set(-1.24, 1.08, 0)
    incubatorGroup.add(incFrontBezel)

    const incGlassMat = trackMat(
      new MeshPhysicalMaterial({
        color: 0x0f172a,
        roughness: 0.08,
        metalness: 0.1,
        clearcoat: 1.0,
        transparent: true,
        opacity: 0.72,
      }),
    )
    const incWindow = new Mesh(trackGeo(new BoxGeometry(0.05, 0.92, 2.2)), incGlassMat)
    incWindow.position.set(-1.31, 0.78, 0)
    incubatorGroup.add(incWindow)

    const incChamberGlowMat = trackMat(
      new MeshBasicMaterial({ color: 0x06b6d4, transparent: true, opacity: 0.35 }),
    )
    const incChamberGlow = new Mesh(trackGeo(new BoxGeometry(0.04, 0.78, 2.02)), incChamberGlowMat)
    incChamberGlow.position.set(-1.25, 0.78, 0)
    incubatorGroup.add(incChamberGlow)

    const thermalStripMat = trackMat(new MeshBasicMaterial({ color: 0x22d3ee }))
    const thermalStripLeft = new Mesh(trackGeo(new BoxGeometry(0.07, 1.86, 0.08)), thermalStripMat)
    thermalStripLeft.position.set(-1.31, 1.08, 1.56)
    incubatorGroup.add(thermalStripLeft)

    const thermalStripRight = new Mesh(trackGeo(new BoxGeometry(0.07, 1.86, 0.08)), thermalStripMat)
    thermalStripRight.position.set(-1.31, 1.08, -1.56)
    incubatorGroup.add(thermalStripRight)

    const thermalTopBar = new Mesh(trackGeo(new BoxGeometry(2.45, 0.07, 0.08)), thermalStripMat)
    thermalTopBar.position.set(0, 2.18, 1.76)
    incubatorGroup.add(thermalTopBar)

    const incubatorDisplay = createIncubatorDisplayTexture()
    textures.push(incubatorDisplay.texture)
    const incOledMat = trackMat(new MeshBasicMaterial({ map: incubatorDisplay.texture }))
    const incOled = new Mesh(trackGeo(new PlaneGeometry(1.42, 0.7)), incOledMat)
    incOled.position.set(-1.33, 1.64, 0)
    incOled.rotation.y = -Math.PI / 2
    incubatorGroup.add(incOled)

    // Optical Fluorescence Scanner Bridge (sweeps across 96-well plate in STAGE_5)
    const scannerGroup = new Group()
    scannerGroup.position.set(3.15, 0, PLATE_CENTER_Z)
    scene.add(scannerGroup)

    const scannerBar = new Mesh(trackGeo(new BoxGeometry(0.24, 0.22, 3.68)), brushedSteelMat)
    scannerBar.position.set(0, 1.12, 0)
    scannerBar.castShadow = true
    scannerGroup.add(scannerBar)

    const scannerLegL = new Mesh(trackGeo(new BoxGeometry(0.18, 1.1, 0.16)), darkHousingMat)
    scannerLegL.position.set(0, 0.55, -1.78)
    scannerGroup.add(scannerLegL)

    const scannerLegR = new Mesh(trackGeo(new BoxGeometry(0.18, 1.1, 0.16)), darkHousingMat)
    scannerLegR.position.set(0, 0.55, 1.78)
    scannerGroup.add(scannerLegR)

    const laserSheetMat = trackMat(
      new MeshBasicMaterial({
        color: 0x22d3ee,
        transparent: true,
        opacity: 0.0,
        side: DoubleSide,
        depthWrite: false,
      }),
    )
    const laserSheet = new Mesh(trackGeo(new PlaneGeometry(3.32, 0.85)), laserSheetMat)
    laserSheet.rotation.y = Math.PI / 2
    laserSheet.position.set(0, 0.68, 0)
    scannerGroup.add(laserSheet)

    const laserLineMat = trackMat(new MeshBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.0 }))
    const laserLine = new Mesh(trackGeo(new BoxGeometry(0.05, 0.02, 3.26)), laserLineMat)
    laserLine.position.set(0, 0.39, 0)
    scannerGroup.add(laserLine)

    // -------------------------------------------------------------------------
    // Back Rail Gantry Frame + In-World Nano Banana 3 Optical QC Monitor
    // -------------------------------------------------------------------------
    const gantryFrameMat = trackMat(
      new MeshStandardMaterial({ color: 0x475569, roughness: 0.26, metalness: 0.88 }),
    )
    const railMat = trackMat(
      new MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.18, metalness: 0.94 }),
    )

    // Left & Right Stanchions
    for (const sx of [-6.4, 6.9]) {
      const rearPost = new Mesh(trackGeo(new BoxGeometry(0.32, 3.8, 0.38)), gantryFrameMat)
      rearPost.position.set(sx, 1.85, -3.7)
      rearPost.castShadow = true
      scene.add(rearPost)

      const frontPost = new Mesh(trackGeo(new BoxGeometry(0.28, 3.5, 0.32)), gantryFrameMat)
      frontPost.position.set(sx, 1.7, 3.65)
      frontPost.castShadow = true
      scene.add(frontPost)

      const sideTie = new Mesh(trackGeo(new BoxGeometry(0.24, 0.26, 7.65)), gantryFrameMat)
      sideTie.position.set(sx, 3.52, -0.02)
      scene.add(sideTie)
    }

    // Twin Brushed X-Rails
    const backRail = new Mesh(trackGeo(new BoxGeometry(13.5, 0.22, 0.22)), railMat)
    backRail.position.set(0.25, 3.55, -3.65)
    scene.add(backRail)

    const frontRail = new Mesh(trackGeo(new BoxGeometry(13.5, 0.18, 0.18)), railMat)
    frontRail.position.set(0.25, 3.38, 3.62)
    scene.add(frontRail)

    // In-World Nano Banana 3 Optical QC Monitor (mounted on back rail)
    const monitorGroup = new Group()
    monitorGroup.position.set(0.55, 3.55, -3.72)
    monitorGroup.rotation.x = 0.2
    scene.add(monitorGroup)

    const monitorChassis = new Mesh(trackGeo(new BoxGeometry(3.85, 2.26, 0.16)), darkHousingMat)
    monitorChassis.castShadow = true
    monitorGroup.add(monitorChassis)

    const monitorTrim = new Mesh(trackGeo(new BoxGeometry(3.92, 2.33, 0.09)), brushedSteelMat)
    monitorTrim.position.z = -0.04
    monitorGroup.add(monitorTrim)

    const monitorLedMat = trackMat(new MeshBasicMaterial({ color: 0xa78bfa }))
    const monitorLed = new Mesh(trackGeo(new BoxGeometry(0.62, 0.05, 0.05)), monitorLedMat)
    monitorLed.position.set(0, 1.07, 0.08)
    monitorGroup.add(monitorLed)

    const fallbackMonTex = createFallbackMonitorTexture()
    textures.push(fallbackMonTex)
    const monitorScreenMat = trackMat(new MeshBasicMaterial({ map: fallbackMonTex }))
    const monitorScreen = new Mesh(trackGeo(new PlaneGeometry(3.56, 1.98)), monitorScreenMat)
    monitorScreen.position.set(0, -0.02, 0.086)
    monitorGroup.add(monitorScreen)

    const textureLoader = new TextureLoader()
    const loadedCaptureTextures = new Map<string, Texture>()
    let activeMonitorUrl = ''

    const syncMonitorTexture = (url: string | undefined): void => {
      if (disposed || url === undefined || url === '' || url === activeMonitorUrl) return
      activeMonitorUrl = url
      const cached = loadedCaptureTextures.get(url)
      if (cached !== undefined) {
        monitorScreenMat.map = cached
        monitorScreenMat.needsUpdate = true
        return
      }
      textureLoader.load(
        url,
        tex => {
          if (disposed) {
            tex.dispose()
            return
          }
          tex.colorSpace = SRGBColorSpace
          loadedCaptureTextures.set(url, tex)
          textures.push(tex)
          if (activeMonitorUrl === url) {
            monitorScreenMat.map = tex
            monitorScreenMat.needsUpdate = true
          }
        },
        undefined,
        () => {
          // Keep previous or fallback texture cleanly
        },
      )
    }

    // -------------------------------------------------------------------------
    // Articulated Precision Gantry Liquid-Handling Robotic Arm
    // -------------------------------------------------------------------------
    const yBridgeGroup = new Group()
    yBridgeGroup.position.set(0, 0, 0)
    scene.add(yBridgeGroup)

    const yBeam = new Mesh(trackGeo(new BoxGeometry(0.34, 0.28, 7.52)), brushedSteelMat)
    yBeam.position.set(0, 3.68, -0.02)
    yBeam.castShadow = true
    yBridgeGroup.add(yBeam)

    const yGuideRail = new Mesh(trackGeo(new BoxGeometry(0.12, 0.1, 7.2)), railMat)
    yGuideRail.position.set(0.18, 3.55, -0.02)
    yBridgeGroup.add(yGuideRail)

    const carriageGroup = new Group()
    carriageGroup.position.set(0, 0, 0)
    yBridgeGroup.add(carriageGroup)

    const carriageBody = new Mesh(trackGeo(new BoxGeometry(0.62, 0.56, 0.68)), darkHousingMat)
    carriageBody.position.set(0, 3.52, 0)
    carriageBody.castShadow = true
    carriageGroup.add(carriageBody)

    const zColumn = new Mesh(trackGeo(new BoxGeometry(0.28, 2.3, 0.3)), railMat)
    zColumn.position.set(0, 2.85, 0)
    carriageGroup.add(zColumn)

    const pipettorHead = new Group()
    pipettorHead.position.set(0, 1.9, 0)
    carriageGroup.add(pipettorHead)

    const headHousing = new Mesh(trackGeo(new BoxGeometry(0.46, 0.72, 1.24)), brushedSteelMat)
    headHousing.position.set(0, 0.36, 0)
    headHousing.castShadow = true
    pipettorHead.add(headHousing)

    const statusCollarMat = trackMat(
      new MeshBasicMaterial({ color: 0x10b981 }),
    )
    const statusCollar = new Mesh(trackGeo(new TorusGeometry(0.28, 0.042, 12, 28)), statusCollarMat)
    statusCollar.rotation.x = Math.PI / 2
    statusCollar.position.set(0, 0.74, 0)
    pipettorHead.add(statusCollar)

    const manifoldBar = new Mesh(trackGeo(new BoxGeometry(0.22, 0.18, 1.38)), darkHousingMat)
    manifoldBar.position.set(0, -0.04, 0)
    pipettorHead.add(manifoldBar)

    // 8-Channel Stainless Nozzles, Animated Plungers & Detachable Sterile Tips
    const plungerGroup = new Group()
    pipettorHead.add(plungerGroup)

    const tipsGroup = new Group()
    pipettorHead.add(tipsGroup)

    const barrelGeo = trackGeo(new CylinderGeometry(0.032, 0.032, 0.32, 10))
    const plungerGeo = trackGeo(new CylinderGeometry(0.018, 0.018, 0.28, 8))
    const activeTipGeo = trackGeo(new CylinderGeometry(0.034, 0.012, 0.44, 10))
    const activeTipMat = trackMat(
      new MeshPhysicalMaterial({
        color: 0xe0f2fe,
        roughness: 0.1,
        clearcoat: 1.0,
        transparent: true,
        opacity: 0.84,
      }),
    )

    for (let ch = 0; ch < 8; ch += 1) {
      const cz = (ch - 3.5) * 0.165
      const barrel = new Mesh(barrelGeo, railMat)
      barrel.position.set(0, -0.24, cz)
      pipettorHead.add(barrel)

      const plunger = new Mesh(plungerGeo, railMat)
      plunger.position.set(0, 0.82, cz)
      plungerGroup.add(plunger)

      const tip = new Mesh(activeTipGeo, activeTipMat)
      tip.position.set(0, -0.56, cz)
      tipsGroup.add(tip)
    }

    const dropletMat = trackMat(
      new MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.0 }),
    )
    const dropletMesh = new Mesh(trackGeo(new SphereGeometry(0.055, 12, 12)), dropletMat)
    dropletMesh.position.set(0, -0.84, 0)
    pipettorHead.add(dropletMesh)

    // -------------------------------------------------------------------------
    // Real-World JSON -> Left Main Agent Optical Fiber Conduit & Energy Packets
    // -------------------------------------------------------------------------
    const conduitCurve = new CatmullRomCurve3([
      new Vector3(-5.1, 0.42, -2.35),
      new Vector3(-6.2, 0.95, -1.6),
      new Vector3(-7.35, 1.48, -0.15),
      new Vector3(-8.55, 1.85, 1.35),
      new Vector3(-10.1, 2.1, 2.55),
    ])
    const conduitMat = trackMat(
      new MeshPhysicalMaterial({
        color: 0x38bdf8,
        emissive: 0x0284c7,
        emissiveIntensity: 0.35,
        roughness: 0.15,
        metalness: 0.1,
        transparent: true,
        opacity: 0.34,
      }),
    )
    const conduitTube = new Mesh(trackGeo(new TubeGeometry(conduitCurve, 44, 0.065, 10, false)), conduitMat)
    scene.add(conduitTube)

    const hubBox = new Mesh(trackGeo(new BoxGeometry(0.64, 0.36, 0.56)), darkHousingMat)
    hubBox.position.set(-5.05, 0.22, -2.42)
    scene.add(hubBox)

    const hubBeaconMat = trackMat(new MeshBasicMaterial({ color: 0x22d3ee }))
    const hubBeacon = new Mesh(trackGeo(new BoxGeometry(0.42, 0.06, 0.08)), hubBeaconMat)
    hubBeacon.position.set(-5.05, 0.42, -2.16)
    scene.add(hubBeacon)

    const packetGeo = trackGeo(new SphereGeometry(0.11, 12, 12))
    const packetPool: ConduitPacket[] = []
    for (let i = 0; i < 24; i += 1) {
      const mat = trackMat(new MeshBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.95 }))
      const mesh = new Mesh(packetGeo, mat)
      mesh.visible = false
      scene.add(mesh)
      packetPool.push({
        mesh,
        mat,
        t: 0,
        speed: 0.65,
        active: false,
        baseScale: 1,
      })
    }

    let nextPacketCursor = 0
    const spawnPacket = (hex: number, speed: number, scale: number): void => {
      const p = packetPool[nextPacketCursor % packetPool.length]!
      nextPacketCursor += 1
      p.active = true
      p.t = 0
      p.speed = speed
      p.baseScale = scale
      p.mat.color.setHex(hex)
      p.mat.opacity = 0.96
      p.mesh.visible = true
      p.mesh.scale.setScalar(scale)
    }

    // Ambient Cleanroom Optical Dust Particles
    const particleCount = 65
    const pPositions = new Float32Array(particleCount * 3)
    for (let i = 0; i < particleCount; i += 1) {
      pPositions[i * 3] = (Math.random() - 0.5) * 18
      pPositions[i * 3 + 1] = 0.4 + Math.random() * 5.2
      pPositions[i * 3 + 2] = (Math.random() - 0.5) * 12
    }
    const pGeo = trackGeo(new BufferGeometry())
    pGeo.setAttribute('position', new Float32BufferAttribute(pPositions, 3))
    const pMat = trackMat(
      new PointsMaterial({
        color: 0x7dd3fc,
        size: 0.055,
        transparent: true,
        opacity: 0.36,
      }),
    )
    const ambientPoints = new Points(pGeo, pMat)
    scene.add(ambientPoints)

    // -------------------------------------------------------------------------
    // Dynamic Theme Application (DSH Dark / Light Mode)
    // -------------------------------------------------------------------------
    const applyTheme = (dark: boolean): void => {
      const bgHex = dark ? 0x070d18 : 0xeef4fa
      scene.background = new Color(bgHex)
      scene.fog = new FogExp2(bgHex, dark ? 0.022 : 0.014)
      floorMat.color.setHex(dark ? 0x0a1220 : 0xe2ebf5)
      deckMat.color.setHex(dark ? 0x162234 : 0xcbd5e1)
      deckRimMat.color.setHex(dark ? 0x94a3b8 : 0x64748b)
      zoneFrameMat.color.setHex(dark ? 0x22334a : 0x94a3b8)
      ambientLight.intensity = dark ? 0.54 : 0.88
      keyLight.intensity = dark ? 1.85 : 2.1
      gridDark.visible = dark
      gridLight.visible = !dark
      pMat.color.setHex(dark ? 0x7dd3fc : 0x38bdf8)
      pMat.opacity = dark ? 0.38 : 0.22
    }
    applyTheme(currentDark)

    const themeObserver = new MutationObserver(() => {
      if (disposed) return
      const nextDark = detectDarkTheme()
      if (nextDark !== currentDark) {
        currentDark = nextDark
        applyTheme(currentDark)
        const nextEnv = createCleanroomEnvTexture(renderer, currentDark)
        scene.environment = nextEnv
        envTex.dispose()
        envTex = nextEnv
      }
    })
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme', 'data-ds-dark-theme'],
    })
    if (document.body !== null) {
      themeObserver.observe(document.body, {
        attributes: true,
        attributeFilter: ['class', 'data-theme', 'data-ds-dark-theme'],
      })
    }

    // -------------------------------------------------------------------------
    // Custom Smooth Pointer-Drag Orbit + Wheel Zoom Camera Controller
    // -------------------------------------------------------------------------
    const currentPose: SphericalPose = { ...cameraGoalRef.current }
    let dragging = false
    let panMode = false
    let lastPtrX = 0
    let lastPtrY = 0

    const onPointerDown = (ev: PointerEvent): void => {
      dragging = true
      panMode = ev.button === 2 || ev.shiftKey
      lastPtrX = ev.clientX
      lastPtrY = ev.clientY
      try {
        renderer.domElement.setPointerCapture(ev.pointerId)
      } catch {
        // ignore if unsupported
      }
    }

    const onPointerMove = (ev: PointerEvent): void => {
      if (!dragging) return
      const dx = ev.clientX - lastPtrX
      const dy = ev.clientY - lastPtrY
      lastPtrX = ev.clientX
      lastPtrY = ev.clientY
      const goal = cameraGoalRef.current
      if (panMode) {
        goal.targetX = MathUtils.clamp(goal.targetX - dx * 0.012, -6.5, 6.5)
        goal.targetZ = MathUtils.clamp(goal.targetZ - dy * 0.012, -4.5, 4.5)
      } else {
        goal.theta -= dx * 0.0072
        goal.phi = MathUtils.clamp(goal.phi - dy * 0.0062, 0.22, 1.44)
      }
    }

    const onPointerUp = (ev: PointerEvent): void => {
      dragging = false
      try {
        renderer.domElement.releasePointerCapture(ev.pointerId)
      } catch {
        // ignore
      }
    }

    const onWheel = (ev: WheelEvent): void => {
      ev.preventDefault()
      const goal = cameraGoalRef.current
      goal.radius = MathUtils.clamp(goal.radius * (1 + ev.deltaY * 0.0011), 2.4, 22.0)
    }

    const onContextMenu = (ev: MouseEvent): void => {
      ev.preventDefault()
    }

    renderer.domElement.addEventListener('pointerdown', onPointerDown)
    renderer.domElement.addEventListener('pointermove', onPointerMove)
    renderer.domElement.addEventListener('pointerup', onPointerUp)
    renderer.domElement.addEventListener('pointercancel', onPointerUp)
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false })
    renderer.domElement.addEventListener('contextmenu', onContextMenu)

    // ResizeObserver for crisp dynamic right-sidebar resizing
    const resizeObserver = new ResizeObserver(() => {
      if (disposed) return
      const nextW = Math.max(container.clientWidth, 160)
      const nextH = Math.max(container.clientHeight, 140)
      currentAspect = nextW / nextH
      camera.aspect = currentAspect
      camera.updateProjectionMatrix()
      renderer.setSize(nextW, nextH)
    })
    resizeObserver.observe(container)

    // -------------------------------------------------------------------------
    // Main 60fps Animation Loop
    // -------------------------------------------------------------------------
    let rafId = 0
    let lastTime: number | null = null
    let fpsFrames = 0
    let fpsWindowStart = performance.now()
    let lastHandledPulseSeq = 0
    let ambientPacketAccum = 0
    let lastCompletedTips = -1

    const armCurrent = new Vector3(PLATE_CENTER_X, 1.85, PLATE_CENTER_Z)
    const armTarget = new Vector3(PLATE_CENTER_X, 1.85, PLATE_CENTER_Z)
    const tempVec = new Vector3()
    const tempColor = new Color()

    const tick = (now: number): void => {
      if (disposed) return
      rafId = requestAnimationFrame(tick)
      // Strictly clamp dt to [0, 0.05] so frame-1 rAF timestamps earlier than commit time never go negative
      const dt = lastTime === null ? 0.016 : MathUtils.clamp((now - lastTime) / 1000, 0, 0.05)
      lastTime = now
      const tSec = now * 0.001

      fpsFrames += 1
      if (now - fpsWindowStart >= 900) {
        const measured = Math.round((fpsFrames * 1000) / (now - fpsWindowStart))
        setFps(measured)
        fpsFrames = 0
        fpsWindowStart = now
      }

      const snap = snapshotRef.current
      const damp = 1 - Math.exp(-8.5 * dt)

      // 1. Camera critically-damped lerp with automatic narrow-aspect pull-back (Dual Split framing)
      const goal = cameraGoalRef.current
      currentPose.theta = MathUtils.lerp(currentPose.theta, goal.theta, damp)
      currentPose.phi = MathUtils.lerp(currentPose.phi, goal.phi, damp)
      currentPose.radius = MathUtils.lerp(currentPose.radius, goal.radius, damp)
      currentPose.targetX = MathUtils.lerp(currentPose.targetX, goal.targetX, damp)
      currentPose.targetY = MathUtils.lerp(currentPose.targetY, goal.targetY, damp)
      currentPose.targetZ = MathUtils.lerp(currentPose.targetZ, goal.targetZ, damp)

      const aspectScale =
        currentAspect < 1.15 ? Math.min(1.48, 1.25 / Math.max(currentAspect, 0.65)) : 1
      const effectiveRadius = currentPose.radius * aspectScale
      const sinPhi = Math.sin(currentPose.phi)
      camera.position.set(
        currentPose.targetX + effectiveRadius * sinPhi * Math.sin(currentPose.theta),
        currentPose.targetY + effectiveRadius * Math.cos(currentPose.phi),
        currentPose.targetZ + effectiveRadius * sinPhi * Math.cos(currentPose.theta),
      )
      camera.lookAt(currentPose.targetX, currentPose.targetY, currentPose.targetZ)

      // 2. Sync Robotic Arm Target Position & Mechanics
      if (snap !== null) {
        const arm = snap.arm
        const wellCoord = parseWellId(arm.targetWell)
        if (arm.toolState === 'pick_tip' || arm.toolState === 'eject_tip') {
          armTarget.set(-4.85, 1.38, -0.65)
        } else if (arm.toolState === 'aspirate') {
          armTarget.set(-2.72, 1.25, snap.stage === 'STAGE_3_MIX_TRANSFER' ? 1.38 : -1.32)
        } else if (wellCoord !== null) {
          const wp = wellWorldPosition(wellCoord.rowIdx, wellCoord.colIdx)
          const lowerY =
            arm.toolState === 'dispense' || arm.toolState === 'mix'
              ? 1.18
              : arm.toolState === 'estop'
                ? 1.62
                : 1.56
          armTarget.set(wp.x, lowerY, wp.z)
        } else {
          // Continuous TCP mm -> 3D deck coordinate mapping aligned 1:1 with SBS 9.0 mm well pitch
          // Simulator plate center: x = 229.5 mm (180 + 5.5*9), y = 71.5 mm (40 + 3.5*9)
          const tcpX = Number.isFinite(arm.tcpMm?.x) ? arm.tcpMm.x : 229.5
          const tcpY = Number.isFinite(arm.tcpMm?.y) ? arm.tcpMm.y : 71.5
          const tcpZ = Number.isFinite(arm.tcpMm?.z) ? arm.tcpMm.z : 100
          const mappedX = MathUtils.clamp(
            PLATE_CENTER_X + (tcpX - 229.5) * (WELL_PITCH_X / 9.0),
            -5.2,
            3.2,
          )
          const mappedZ = MathUtils.clamp(
            PLATE_CENTER_Z + (tcpY - 71.5) * (WELL_PITCH_Z / 9.0),
            -2.5,
            2.5,
          )
          const mappedY = MathUtils.clamp(1.12 + (tcpZ / 150) * 1.18, 1.1, 2.38)
          armTarget.set(mappedX, mappedY, mappedZ)
        }

        const armDamp = 1 - Math.exp(-7.0 * dt)
        armCurrent.lerp(armTarget, armDamp)

        // Subtle micro-vibration proportional to telemetry.vibrationMmS
        const vibAmp = Math.min(snap.telemetry.vibrationMmS * 0.015, 0.045)
        const vibX = vibAmp > 0.002 ? Math.sin(tSec * 52) * vibAmp : 0
        const vibZ = vibAmp > 0.002 ? Math.cos(tSec * 47) * vibAmp : 0

        yBridgeGroup.position.x = armCurrent.x + vibX
        carriageGroup.position.z = armCurrent.z + vibZ
        pipettorHead.position.y = armCurrent.y

        armAccentLight.position.set(armCurrent.x, armCurrent.y + 0.5, armCurrent.z)

        // Detachable tips & plunger stroke animation
        tipsGroup.visible =
          arm.tipMounted ||
          arm.toolState === 'aspirate' ||
          arm.toolState === 'dispense' ||
          arm.toolState === 'mix'

        if (arm.toolState === 'dispense' || arm.toolState === 'aspirate' || arm.toolState === 'mix') {
          plungerGroup.position.y = Math.sin(tSec * 12.0) * 0.14
          dropletMat.opacity = 0.45 + 0.45 * Math.abs(Math.sin(tSec * 9.0))
          dropletMesh.scale.setScalar(0.75 + 0.35 * Math.sin(tSec * 9.0))
          dropletMat.color.setHex(arm.toolState === 'aspirate' ? 0x22d3ee : 0xfbbf24)
        } else {
          plungerGroup.position.y = MathUtils.lerp(plungerGroup.position.y, 0, damp)
          dropletMat.opacity = MathUtils.lerp(dropletMat.opacity, 0, damp)
        }

        // RGB Status Collar Ring
        const isEstop = arm.toolState === 'estop' || arm.torqueNm > 1.8
        if (isEstop) {
          const blink = Math.sin(tSec * 14) > 0
          statusCollarMat.color.setHex(blink ? 0xef4444 : 0xf59e0b)
          armAccentLight.color.setHex(0xef4444)
        } else if (
          arm.toolState === 'dispense' ||
          arm.toolState === 'aspirate' ||
          arm.toolState === 'mix' ||
          arm.toolState === 'pick_tip'
        ) {
          statusCollarMat.color.setHex(0x22d3ee)
          armAccentLight.color.setHex(0x22d3ee)
        } else if (arm.toolState === 'scan') {
          statusCollarMat.color.setHex(0xa78bfa)
          armAccentLight.color.setHex(0xa78bfa)
        } else {
          statusCollarMat.color.setHex(0x10b981)
          armAccentLight.color.setHex(0x10b981)
        }

        // Reagent liquid surface shimmer
        cyanLiquid.position.y = 0.19 + Math.sin(tSec * 2.4) * 0.008
        amberLiquid.position.y = 0.18 + Math.cos(tSec * 2.1) * 0.008

        // Tip rack visual depletion synced to completedWells
        const consumedTips = Math.min(96, Math.floor(snap.completedWells * 0.6))
        if (consumedTips !== lastCompletedTips) {
          lastCompletedTips = consumedTips
          for (let i = 0; i < 96; i += 1) {
            const row = Math.floor(i / 12)
            const col = i % 12
            const rp = rackPositions[0]!
            const tx = rp.x + (col - 5.5) * 0.175
            const tz = rp.z + (row - 3.5) * 0.185
            dummy.position.set(tx, 0.56, tz)
            const depleted = i < consumedTips
            dummy.scale.set(depleted ? 0.001 : 1, depleted ? 0.001 : 1, depleted ? 0.001 : 1)
            dummy.updateMatrix()
            tipInstanced.setMatrixAt(i, dummy.matrix)
          }
          tipInstanced.instanceMatrix.needsUpdate = true
        }

        // 3. Sync 96-Well Microplate Liquid Columns, Colorimetry & Fluorescence
        let anomalyWell: WellState | null = null
        const scanMode = snap.stage === 'STAGE_5_PLATE_SCAN' || snap.stage === 'COMPLETED'
        for (let i = 0; i < snap.wells.length; i += 1) {
          const w = snap.wells[i]!
          const vis = wellVisuals.get(w.id)
          if (vis === undefined) continue
          const ratio =
            w.targetVolumeUl > 0 ? MathUtils.clamp(w.volumeUl / w.targetVolumeUl, 0, 1.08) : 0
          vis.targetFill = ratio
          vis.currentFill = MathUtils.lerp(vis.currentFill, vis.targetFill, damp)

          const hasLiquid = vis.currentFill > 0.025
          vis.liquidMesh.visible = hasLiquid
          vis.meniscusMesh.visible = hasLiquid

          if (hasLiquid) {
            const hScale = Math.max(0.06, vis.currentFill)
            vis.liquidMesh.scale.set(1, hScale, 1)
            vis.liquidMesh.position.y = 0.1 + (0.24 * hScale) / 2
            vis.meniscusMesh.position.y = 0.1 + 0.24 * hScale + 0.006

            tempColor.set(w.colorHex || '#38bdf8')
            vis.liquidMat.color.copy(tempColor)
            vis.liquidMat.emissive.copy(tempColor)

            const fluoBoost =
              scanMode && w.fluorescenceRfu !== null
                ? MathUtils.clamp(w.fluorescenceRfu / 45000, 0.18, 0.95)
                : w.od450 !== null
                  ? MathUtils.clamp(w.od450 / 3.2, 0.08, 0.42)
                  : 0.14
            vis.liquidMat.emissiveIntensity =
              w.status === 'bubble_alert' || w.status === 'shortfall_alert'
                ? 0.55 + 0.35 * Math.sin(tSec * 8)
                : fluoBoost
            vis.meniscusMat.color.copy(tempColor).lerp(new Color(0xffffff), 0.55)
          }

          if (
            anomalyWell === null &&
            (w.status === 'bubble_alert' || w.status === 'shortfall_alert')
          ) {
            anomalyWell = w
          }
        }

        // Anomalous Well Beacon (C4 Bubble / Shortfall)
        if (anomalyWell !== null) {
          const vis = wellVisuals.get(anomalyWell.id)
          if (vis !== undefined) {
            anomalyGroup.visible = true
            anomalyGroup.position.set(vis.x, 0, vis.z)
            const pulse = 1 + 0.18 * Math.sin(tSec * 6.5)
            anomalyHalo.scale.setScalar(pulse)
            anomalyOuterRing.scale.setScalar(1 + 0.28 * Math.sin(tSec * 4.5 + 1.1))
            anomalyOuterRing.position.y = PLATE_TOP_Y + 0.14 + 0.06 * Math.sin(tSec * 4.5)
            anomalyBeaconMat.opacity = 0.16 + 0.14 * Math.abs(Math.sin(tSec * 5.2))
            trappedBubble.position.y = PLATE_TOP_Y - 0.1 + 0.015 * Math.sin(tSec * 4.0)
          }
        } else {
          anomalyGroup.visible = false
        }

        // 4. Sync CO2 Incubator OLED Readout & Thermal Status Strip
        const tel = snap.telemetry
        const drift = tel.tempDriftActive || Math.abs(tel.incubatorTempC - tel.targetTempC) > 0.65
        incubatorDisplay.draw(tel.incubatorTempC, tel.targetTempC, tel.co2Pct, drift)
        if (drift) {
          const hotPulse = 0.5 + 0.5 * Math.sin(tSec * 9.5)
          tempColor.setHex(0xf97316).lerp(new Color(0xef4444), hotPulse)
          thermalStripMat.color.copy(tempColor)
          incChamberGlowMat.color.copy(tempColor)
          incChamberGlowMat.opacity = 0.42 + 0.24 * hotPulse
        } else {
          thermalStripMat.color.setHex(0x22d3ee)
          incChamberGlowMat.color.setHex(0x06b6d4)
          incChamberGlowMat.opacity = 0.32
        }

        // 5. Optical Fluorescence Scanner Bridge Sweep (STAGE_5_PLATE_SCAN)
        const isScanning = snap.stage === 'STAGE_5_PLATE_SCAN' || snap.arm.toolState === 'scan'
        const targetScanX = isScanning
          ? PLATE_CENTER_X + Math.sin(tSec * 1.45) * 2.15
          : 3.15
        scannerGroup.position.x = MathUtils.lerp(scannerGroup.position.x, targetScanX, 1 - Math.exp(-5 * dt))
        laserSheetMat.opacity = MathUtils.lerp(
          laserSheetMat.opacity,
          isScanning ? 0.26 + 0.08 * Math.sin(tSec * 10) : 0,
          damp,
        )
        laserLineMat.opacity = MathUtils.lerp(laserLineMat.opacity, isScanning ? 0.92 : 0, damp)

        // 6. Sync In-World Nano Banana 3 Monitor Texture
        syncMonitorTexture(snap.latestCapture?.url)
        monitorLedMat.color.setHex(
          snap.latestCapture?.source === 'banana-live' ? 0xc084fc : 0x22d3ee,
        )
      } else {
        // Idle gentle patrol before first snapshot arrives
        const idleX = PLATE_CENTER_X + Math.sin(tSec * 0.65) * 1.6
        const idleZ = PLATE_CENTER_Z + Math.cos(tSec * 0.45) * 0.85
        yBridgeGroup.position.x = MathUtils.lerp(yBridgeGroup.position.x, idleX, damp)
        carriageGroup.position.z = MathUtils.lerp(carriageGroup.position.z, idleZ, damp)
        pipettorHead.position.y = MathUtils.lerp(pipettorHead.position.y, 1.72, damp)
      }

      // 7. Real-World JSON Optical Conduit Particle Bursts -> Left Main Agent
      const pulse = lastPulseRef.current
      if (pulse !== null && pulse.seq !== lastHandledPulseSeq) {
        lastHandledPulseSeq = pulse.seq
        if (pulse.agentBurst || pulse.severity === 'critical') {
          spawnPacket(0xf97316, 1.18, 1.45)
          spawnPacket(0xef4444, 0.96, 1.25)
          spawnPacket(0xfbbf24, 0.82, 1.1)
          hubBeaconMat.color.setHex(0xf97316)
        } else if (pulse.category === 'vision' || pulse.category === 'scan') {
          spawnPacket(0xa78bfa, 0.92, 1.15)
          hubBeaconMat.color.setHex(0xa78bfa)
        } else if (pulse.category === 'telemetry') {
          spawnPacket(0x34d399, 0.78, 0.95)
          hubBeaconMat.color.setHex(0x34d399)
        } else {
          spawnPacket(0x22d3ee, 0.86, 1.0)
          hubBeaconMat.color.setHex(0x22d3ee)
        }
      }

      // Steady ambient telemetry packet stream when connected
      ambientPacketAccum += dt
      if (ambientPacketAccum > 1.15) {
        ambientPacketAccum = 0
        spawnPacket(0x38bdf8, 0.56, 0.78)
      }

      for (let i = 0; i < packetPool.length; i += 1) {
        const p = packetPool[i]!
        if (!p.active) continue
        p.t += dt * p.speed
        if (p.t >= 1) {
          p.active = false
          p.mesh.visible = false
          continue
        }
        const u = MathUtils.clamp(p.t, 0, 1)
        conduitCurve.getPointAt(u, tempVec)
        p.mesh.position.copy(tempVec)
        const fade = u < 0.12 ? u / 0.12 : u > 0.82 ? (1 - u) / 0.18 : 1
        p.mat.opacity = MathUtils.clamp(fade, 0, 1)
        p.mesh.scale.setScalar(p.baseScale * (0.85 + 0.25 * Math.sin(u * Math.PI)))
      }

      // Gentle ambient dust drift
      ambientPoints.rotation.y = tSec * 0.025

      renderer.render(scene, camera)
    }

    rafId = requestAnimationFrame(tick)

    return () => {
      disposed = true
      cancelAnimationFrame(rafId)
      themeObserver.disconnect()
      resizeObserver.disconnect()
      renderer.domElement.removeEventListener('pointerdown', onPointerDown)
      renderer.domElement.removeEventListener('pointermove', onPointerMove)
      renderer.domElement.removeEventListener('pointerup', onPointerUp)
      renderer.domElement.removeEventListener('pointercancel', onPointerUp)
      renderer.domElement.removeEventListener('wheel', onWheel)
      renderer.domElement.removeEventListener('contextmenu', onContextMenu)

      for (const g of geometries) g.dispose()
      for (const m of materials) m.dispose()
      for (const tex of textures) tex.dispose()
      envTex.dispose()
      renderer.dispose()
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement)
      }
    }
  }, [])

  if (webglError !== null) {
    return (
      <div className="ll-3d-fallback">
        <strong>{L('3D 数字孪生 WebGL 渲染回退', '3D Digital Twin WebGL Fallback')}</strong>
        <span>{webglError}</span>
        {snapshot !== null && (
          <span style={{ fontFamily: 'var(--ll-font-mono)', fontSize: 11 }}>
            TCP ({snapshot.arm.tcpMm.x.toFixed(1)}, {snapshot.arm.tcpMm.y.toFixed(1)},{' '}
            {snapshot.arm.tcpMm.z.toFixed(1)}) mm · {armStateLabel(snapshot.arm.toolState)} ·{' '}
            {snapshot.completedWells}/96
          </span>
        )}
      </div>
    )
  }

  const arm = snapshot?.arm
  const isEstop = arm?.toolState === 'estop' || (arm?.torqueNm ?? 0) > 1.8

  return (
    <div className="ll-3d-root">
      <div ref={hostRef} className="ll-3d-canvas-host" aria-label={L('3D 湿实验数字孪生画布', '3D Wet-Lab Digital Twin Canvas')} />

      {/* Top Glassmorphic Telemetry HUD */}
      <div className="ll-3d-hud-top">
        <div className="ll-hud-pill-row">
          <span className="ll-hud-badge">
            <span className="ll-hud-badge-label">TCP</span>
            {arm !== undefined
              ? `${arm.tcpMm.x.toFixed(0)}, ${arm.tcpMm.y.toFixed(0)}, ${arm.tcpMm.z.toFixed(0)} mm`
              : '--'}
          </span>
          <span className={`ll-hud-badge ${isEstop ? 'is-alert' : ''}`}>
            <span className="ll-hud-badge-label">{L('臂态', 'ARM')}</span>
            {arm !== undefined ? armStateLabel(arm.toolState) : '--'}
          </span>
          {arm?.targetWell !== undefined && arm.targetWell !== null && (
            <span className="ll-hud-badge">
              <span className="ll-hud-badge-label">{L('孔位', 'WELL')}</span>
              {arm.targetWell}
            </span>
          )}
          <span className={`ll-hud-badge ${(arm?.torqueNm ?? 0) > 1.8 ? 'is-alert' : ''}`}>
            <span className="ll-hud-badge-label">{L('扭矩', 'TRQ')}</span>
            {arm !== undefined ? `${arm.torqueNm.toFixed(2)} N·m` : '--'}
          </span>
        </div>

        <div className="ll-hud-pill-row">
          <span className="ll-hud-badge">
            {connected ? 'LIVE' : 'SYNC'} · {fps} FPS
          </span>
        </div>
      </div>

      {/* Bottom Camera Preset Pills + Left Agent Optical Conduit Indicator */}
      <div className="ll-3d-hud-bottom">
        <div className="ll-cam-presets" role="group" aria-label={L('3D 相机视角预设', '3D Camera Presets')}>
          <button
            type="button"
            className={`ll-cam-pill ${preset === 'iso' ? 'is-active' : ''}`}
            onClick={() => { selectPreset('iso') }}
          >
            {L('总览 ISO', 'Overview')}
          </button>
          <button
            type="button"
            className={`ll-cam-pill ${preset === 'plate' ? 'is-active' : ''}`}
            onClick={() => { selectPreset('plate') }}
          >
            {L('96孔板俯拍', '96-Well')}
          </button>
          <button
            type="button"
            className={`ll-cam-pill ${preset === 'c4' ? 'is-active' : ''}`}
            onClick={() => { selectPreset('c4') }}
          >
            {L('C4 特写', 'Well C4')}
          </button>
          <button
            type="button"
            className={`ll-cam-pill ${preset === 'incubator' ? 'is-active' : ''}`}
            onClick={() => { selectPreset('incubator') }}
          >
            {L('孵育遥测', 'Incubator')}
          </button>
          <button
            type="button"
            className="ll-cam-pill"
            onClick={() => { selectPreset('iso') }}
          >
            {L('复位', 'Reset')}
          </button>
        </div>

        <span className="ll-conduit-tag" title={L('实时 JSON 与视觉流正经光学通道接入左侧主 Agent', 'Live Real-World JSON stream routing into Left Main Agent')}>
          ◀ {L('JSON → 左侧主 Agent', 'JSON → Agent')}
        </span>
      </div>
    </div>
  )
}
