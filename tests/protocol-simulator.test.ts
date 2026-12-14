import assert from 'node:assert/strict'
import test from 'node:test'
import {
  LabRealWorldEventSchema,
  LabWorldSnapshotSchema,
  type LabRealWorldEvent,
  type LabStageId,
} from '../src/shared/protocol.ts'
import { Banana3ContentService } from '../src/host/banana.ts'
import { LabLiveSimulator } from '../src/host/simulator.ts'

test('LabLiveSimulator completes full 5-stage 96-well ELISA run with schema-valid Real-World JSON events', () => {
  const banana = new Banana3ContentService({ getEnvApiKey: () => undefined })
  const simulator = new LabLiveSimulator({ banana })
  const emitted: LabRealWorldEvent[] = []
  const stagesSeen = new Set<LabStageId>([simulator.getSnapshot().stage])

  simulator.onEvent((event) => {
    // Every single emitted event must strictly satisfy LabRealWorldEventSchema.
    const parsed = LabRealWorldEventSchema.parse(event)
    emitted.push(parsed)
    stagesSeen.add(parsed.stage)
  })

  try {
    let guard = 0
    while (simulator.getSnapshot().stage !== 'COMPLETED' && guard < 120) {
      simulator.step()
      stagesSeen.add(simulator.getSnapshot().stage)
      guard += 1
    }

    const finalSnapshot = LabWorldSnapshotSchema.parse(simulator.getSnapshot())
    assert.equal(finalSnapshot.stage, 'COMPLETED')
    assert.equal(finalSnapshot.stageProgress, 1)
    assert.equal(finalSnapshot.running, false)
    assert.equal(finalSnapshot.completedWells, 96)
    assert.equal(finalSnapshot.wells.length, 96)

    // All 5 active stages plus COMPLETED must be visited in order.
    for (const expectedStage of [
      'STAGE_1_SELF_CHECK',
      'STAGE_2_ASPIRATE_DISPENSE',
      'STAGE_3_MIX_TRANSFER',
      'STAGE_4_INCUBATION_TELEMETRY',
      'STAGE_5_PLATE_SCAN',
      'COMPLETED',
    ] as const) {
      assert.ok(stagesSeen.has(expectedStage), `Expected stage ${expectedStage} to be visited`)
    }

    // Verify 4PL sigmoidal OD450 (0.08..2.45) and fluorescence RFU (120..48500) gradient across columns.
    const wellA1 = finalSnapshot.wells.find(w => w.id === 'A1')
    const wellA6 = finalSnapshot.wells.find(w => w.id === 'A6')
    const wellA12 = finalSnapshot.wells.find(w => w.id === 'A12')
    assert.ok(wellA1 && wellA6 && wellA12)
    assert.equal(wellA1.status, 'scanned')
    assert.ok(wellA1.od450 !== null && wellA1.od450 >= 0.08 && wellA1.od450 <= 2.45)
    assert.ok(wellA12.od450 !== null && wellA12.od450 >= 0.08 && wellA12.od450 <= 0.2)
    assert.ok(wellA1.od450! > wellA6.od450! && wellA6.od450! > wellA12.od450!)
    assert.ok(
      wellA1.fluorescenceRfu !== null
      && wellA12.fluorescenceRfu !== null
      && wellA1.fluorescenceRfu > 30_000
      && wellA12.fluorescenceRfu === 120,
    )

    // Verify all 4 lifecycle preset captures were emitted during the normal run.
    const captureAssetIds = new Set(finalSnapshot.captures.map(c => c.assetId))
    assert.ok(captureAssetIds.has('workstation-overview'))
    assert.ok(captureAssetIds.has('plate-dispensing'))
    assert.ok(captureAssetIds.has('incubator-telemetry-view'))
    assert.ok(captureAssetIds.has('plate-fluorescence-scan'))

    // Final COMPLETED summary event must trigger wakeup dispatchPolicy.
    const completionEvent = emitted.find(e => e.stage === 'COMPLETED' && e.category === 'lifecycle')
    assert.ok(completionEvent)
    assert.equal(completionEvent.dispatchPolicy, 'wakeup')
    assert.ok(completionEvent.media?.assetId === 'plate-fluorescence-scan')
  } finally {
    simulator.dispose()
  }
})

test('LabLiveSimulator handles all 3 injectable anomalies and full autonomous recovery to COMPLETED', () => {
  const banana = new Banana3ContentService({ getEnvApiKey: () => undefined })
  const simulator = new LabLiveSimulator({ banana })
  const emitted: LabRealWorldEvent[] = []
  simulator.onEvent(e => emitted.push(LabRealWorldEventSchema.parse(e)))

  try {
    // Advance into Stage 2 dispensing first.
    simulator.controlRun({ action: 'jump_stage', stage: 'STAGE_2_ASPIRATE_DISPENSE' })
    for (let i = 0; i < 6; i++) simulator.step()

    // 1. Inject bubble anomaly on C4.
    const bubble = simulator.injectAnomaly('bubble', 'c4')
    assert.equal(bubble.alert.code, 'LIQUID_SHORTFALL_BUBBLE')
    assert.equal(bubble.alert.well, 'C4')
    assert.equal(bubble.alert.severity, 'critical')
    assert.equal(bubble.alert.recommendedTool, 'lab_live_command_arm')
    assert.deepEqual(bubble.alert.recommendedArgs, {
      command: 'reaspirate_well',
      well: 'C4',
      volumeUl: 100,
    })
    assert.equal(bubble.event.dispatchPolicy, 'wakeup')
    assert.equal(bubble.event.media?.assetId, 'well-bubble-anomaly')

    const afterBubble = simulator.getSnapshot()
    const wellC4 = afterBubble.wells.find(w => w.id === 'C4')!
    assert.equal(wellC4.status, 'bubble_alert')
    assert.ok(wellC4.volumeUl < 60)

    // Recover bubble anomaly via agent arm command.
    const bubbleRecovery = simulator.commandArm({
      command: 'reaspirate_well',
      well: 'C4',
      volumeUl: 100,
      replaceTip: true,
      reason: 'Bubble cleared via fresh tip re-aspiration',
    })
    assert.equal(bubbleRecovery.ok, true)
    assert.ok(bubbleRecovery.resolvedAlertIds.includes(bubble.alert.alertId))
    const recoveredC4 = simulator.getSnapshot().wells.find(w => w.id === 'C4')!
    assert.equal(recoveredC4.status, 'dispensed')
    assert.equal(recoveredC4.volumeUl, 100)

    // 2. Inject incubator thermal drift anomaly.
    const drift = simulator.injectAnomaly('temp_drift')
    assert.equal(drift.alert.code, 'INCUBATOR_TEMP_DRIFT')
    assert.equal(drift.alert.recommendedTool, 'lab_live_adjust_telemetry')
    assert.equal(drift.event.dispatchPolicy, 'wakeup')
    assert.equal(drift.event.media?.assetId, 'incubator-telemetry-view')
    assert.ok(simulator.getSnapshot().telemetry.incubatorTempC >= 38.5)
    assert.equal(simulator.getSnapshot().telemetry.tempDriftActive, true)

    // Recover thermal drift via telemetry adjustment.
    const driftRecovery = simulator.adjustTelemetry({
      targetTempC: 37.0,
      co2Pct: 5.0,
      resetDrift: true,
      reason: 'Restored 37.0C ELISA thermal PID loop',
    })
    assert.equal(driftRecovery.ok, true)
    assert.equal(driftRecovery.tempDriftActive, false)
    assert.ok(driftRecovery.incubatorTempC < 37.5)
    assert.ok(driftRecovery.resolvedAlertIds.includes(drift.alert.alertId))

    // 3. Inject arm torque collision E-stop while running.
    simulator.controlRun({ action: 'start' })
    const torque = simulator.injectAnomaly('arm_torque')
    assert.equal(torque.alert.code, 'ARM_TORQUE_COLLISION')
    assert.equal(torque.alert.recommendedTool, 'lab_live_command_arm')
    assert.deepEqual(torque.alert.recommendedArgs, { command: 'clear_estop' })
    assert.equal(torque.event.dispatchPolicy, 'wakeup')
    assert.equal(torque.event.media?.assetId, 'arm-torque-hold')

    const duringEstop = simulator.getSnapshot()
    assert.equal(duringEstop.arm.toolState, 'estop')
    assert.equal(duringEstop.arm.torqueNm, 19.4)
    assert.equal(duringEstop.paused, true)

    // Recover E-stop via clear_estop.
    const torqueRecovery = simulator.commandArm({
      command: 'clear_estop',
      reason: 'Verified deck clearance and cleared Z-axis safety latch',
    })
    assert.equal(torqueRecovery.ok, true)
    assert.equal(torqueRecovery.armToolState, 'home')
    assert.equal(torqueRecovery.paused, false)
    assert.ok(torqueRecovery.resolvedAlertIds.includes(torque.alert.alertId))

    // Pause timer and step deterministically through completion.
    simulator.controlRun({ action: 'pause' })
    let guard = 0
    while (simulator.getSnapshot().stage !== 'COMPLETED' && guard < 120) {
      simulator.step()
      guard += 1
    }

    const doneSnap = LabWorldSnapshotSchema.parse(simulator.getSnapshot())
    assert.equal(doneSnap.stage, 'COMPLETED')
    assert.equal(doneSnap.completedWells, 96)
    assert.equal(doneSnap.alerts.filter(a => a.active).length, 0)
    assert.ok(emitted.length > 20)
  } finally {
    simulator.dispose()
  }
})

test('LabLiveSimulator enforces ring buffer bounds across extended runs', () => {
  const banana = new Banana3ContentService({ getEnvApiKey: () => undefined })
  const simulator = new LabLiveSimulator({ banana })

  try {
    // Emit >320 events and >90 telemetry/capture entries via repeated steps & captures.
    for (let i = 0; i < 100; i++) {
      simulator.injectAnomaly('temp_drift')
      simulator.adjustTelemetry({ targetTempC: 37.0, resetDrift: true })
    }
    const snap = LabWorldSnapshotSchema.parse(simulator.getSnapshot())
    assert.ok(snap.recentEvents.length <= 300)
    assert.ok(snap.telemetryHistory.length <= 80)
    assert.ok(snap.captures.length <= 20)
  } finally {
    simulator.dispose()
  }
})
