import { z } from "zod";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
// src/shared/constants.ts
/**
* Shared identifiers, API routes, and 96-well SBS plate constants for @transo/transo-lab-live.
*/
const PLUGIN_ID = "transo-lab-live";
const SCHEMA_VERSION = "lab-live/1.0";
const ROUTES = {
	state: "/api/lab-live/state",
	events: "/api/lab-live/events",
	asset: "/api/lab-live/asset",
	control: "/api/lab-live/control",
	dispatch: "/api/lab-live/dispatch",
	bananaGenerate: "/api/lab-live/banana/generate",
	config: "/api/lab-live/config"
};
const WELL_ROWS = [
	"A",
	"B",
	"C",
	"D",
	"E",
	"F",
	"G",
	"H"
];
const WELL_COLS = [
	1,
	2,
	3,
	4,
	5,
	6,
	7,
	8,
	9,
	10,
	11,
	12
];
const DEFAULT_WAKEUP_COOLDOWN_MS = 5e3;
const DEFAULT_BANANA_MODEL = "gemini-nano-banana-3";
const DEFAULT_BANANA_API_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
// src/shared/protocol.ts
const LAB_STAGE_IDS = [
	"STAGE_1_SELF_CHECK",
	"STAGE_2_ASPIRATE_DISPENSE",
	"STAGE_3_MIX_TRANSFER",
	"STAGE_4_INCUBATION_TELEMETRY",
	"STAGE_5_PLATE_SCAN",
	"COMPLETED"
];
const LabStageIdSchema = z.enum(LAB_STAGE_IDS);
const ARM_TOOL_STATES = [
	"idle",
	"home",
	"pick_tip",
	"aspirate",
	"move",
	"dispense",
	"mix",
	"eject_tip",
	"scan",
	"estop"
];
const ArmToolStateSchema = z.enum(ARM_TOOL_STATES);
const TcpPositionSchema = z.object({
	x: z.number(),
	y: z.number(),
	z: z.number()
});
const ArmPoseSchema = z.object({
	jointsDeg: z.tuple([
		z.number(),
		z.number(),
		z.number(),
		z.number()
	]),
	tcpMm: TcpPositionSchema,
	toolState: ArmToolStateSchema,
	targetWell: z.string().nullable(),
	pipetteVolumeUl: z.number().min(0),
	torqueNm: z.number(),
	speedMmS: z.number().min(0),
	tipMounted: z.boolean(),
	activeChannelCount: z.number().int().min(0).max(96)
});
const WellStatusSchema = z.enum([
	"empty",
	"dispensed",
	"mixed",
	"incubating",
	"scanned",
	"bubble_alert",
	"shortfall_alert",
	"skipped"
]);
const WellStateSchema = z.object({
	id: z.string(),
	row: z.enum(WELL_ROWS),
	col: z.number().int().min(1).max(12),
	volumeUl: z.number().min(0),
	targetVolumeUl: z.number().min(0),
	reagent: z.string(),
	concentrationUm: z.number().min(0),
	od450: z.number().nullable(),
	fluorescenceRfu: z.number().nullable(),
	colorHex: z.string(),
	status: WellStatusSchema,
	updatedAt: z.string()
});
const TelemetrySampleSchema = z.object({
	ts: z.string(),
	incubatorTempC: z.number(),
	targetTempC: z.number(),
	ambientTempC: z.number(),
	humidityPct: z.number(),
	co2Pct: z.number(),
	targetCo2Pct: z.number(),
	deckPressureKpa: z.number(),
	pipettePressurePa: z.number(),
	vibrationMmS: z.number(),
	armTorquePeakNm: z.number(),
	tempDriftActive: z.boolean()
});
const BANANA_CAMERAS = [
	"overhead",
	"well_closeup",
	"plate_scan",
	"incubator",
	"arm_closeup"
];
const BananaCameraSchema = z.enum(BANANA_CAMERAS);
const BananaCaptureSourceSchema = z.enum(["banana-preset", "banana-live"]);
const BananaCaptureMimeTypeSchema = z.enum(["image/png", "image/jpeg"]);
const BananaCaptureSchema = z.object({
	assetId: z.string(),
	url: z.string(),
	localPath: z.string(),
	source: BananaCaptureSourceSchema,
	model: z.string(),
	camera: BananaCameraSchema,
	focusWell: z.string().nullable(),
	caption: z.string(),
	prompt: z.string(),
	width: z.number().int().positive(),
	height: z.number().int().positive(),
	mimeType: BananaCaptureMimeTypeSchema,
	capturedAt: z.string()
});
const LAB_ANOMALY_KINDS = [
	"bubble",
	"temp_drift",
	"arm_torque"
];
const LabAnomalyKindSchema = z.enum(LAB_ANOMALY_KINDS);
const LabAlertCodeSchema = z.enum([
	"LIQUID_SHORTFALL_BUBBLE",
	"INCUBATOR_TEMP_DRIFT",
	"ARM_TORQUE_COLLISION"
]);
const LabAlertSeveritySchema = z.enum(["warning", "critical"]);
const LabAlertSchema = z.object({
	alertId: z.string(),
	code: LabAlertCodeSchema,
	kind: LabAnomalyKindSchema,
	severity: LabAlertSeveritySchema,
	device: z.string(),
	well: z.string().nullable(),
	title: z.string(),
	message: z.string(),
	recommendedTool: z.string(),
	recommendedArgs: z.record(z.string(), z.unknown()),
	active: z.boolean(),
	createdAt: z.string(),
	resolvedAt: z.string().nullable()
});
const AgentDispatchStatusSchema = z.enum([
	"pending",
	"injected",
	"woken",
	"skipped_cooldown",
	"skipped_manual",
	"no_session",
	"failed"
]);
const AgentDispatchModeSchema = z.enum([
	"followup",
	"steer",
	"inject"
]);
const AgentDispatchReceiptSchema = z.object({
	status: AgentDispatchStatusSchema,
	sessionId: z.string().optional(),
	mode: AgentDispatchModeSchema.optional(),
	imageAttached: z.boolean().optional(),
	at: z.string().optional(),
	detail: z.string().optional()
});
const LabEventCategorySchema = z.enum([
	"lifecycle",
	"motion",
	"liquid",
	"telemetry",
	"vision",
	"scan",
	"alert",
	"recovery",
	"agent",
	"control"
]);
const LabEventSeveritySchema = z.enum([
	"info",
	"warning",
	"critical"
]);
const LabDispatchPolicySchema = z.enum([
	"stream_only",
	"inject",
	"wakeup"
]);
const LabRealWorldEventSchema = z.object({
	schemaVersion: z.literal(SCHEMA_VERSION),
	eventId: z.string(),
	seq: z.number().int().nonnegative(),
	ts: z.string(),
	runId: z.string(),
	stage: LabStageIdSchema,
	device: z.string(),
	category: LabEventCategorySchema,
	severity: LabEventSeveritySchema,
	dispatchPolicy: LabDispatchPolicySchema,
	agentDispatch: AgentDispatchReceiptSchema.optional(),
	summary: z.string(),
	payload: z.record(z.string(), z.unknown()),
	media: BananaCaptureSchema.optional()
});
const LabPluginConfigSchema = z.object({
	enabled: z.boolean().default(true),
	autoStart: z.boolean().default(true),
	autoCallAgent: z.boolean().default(true),
	wakeupCooldownMs: z.number().int().min(0).max(3e5).default(DEFAULT_WAKEUP_COOLDOWN_MS),
	bananaModel: z.string().min(1).default(DEFAULT_BANANA_MODEL),
	bananaApiBaseUrl: z.string().url().default(DEFAULT_BANANA_API_BASE_URL)
});
const LabRuntimeConfigViewSchema = z.object({
	autoCallAgent: z.boolean(),
	wakeupCooldownMs: z.number().int().nonnegative(),
	bananaModel: z.string(),
	bananaApiBaseUrl: z.string(),
	bananaLiveConfigured: z.boolean(),
	boundSessionId: z.string().nullable(),
	liveAgentCount: z.number().int().nonnegative(),
	availableSessionIds: z.array(z.string())
});
const LabWorldSnapshotSchema = z.object({
	runId: z.string(),
	running: z.boolean(),
	paused: z.boolean(),
	speed: z.number().positive(),
	stage: LabStageIdSchema,
	stageProgress: z.number().min(0).max(1),
	tickCount: z.number().int().nonnegative(),
	startedAt: z.string(),
	updatedAt: z.string(),
	arm: ArmPoseSchema,
	wells: z.array(WellStateSchema),
	completedWells: z.number().int().nonnegative(),
	telemetry: TelemetrySampleSchema,
	telemetryHistory: z.array(TelemetrySampleSchema),
	alerts: z.array(LabAlertSchema),
	latestCapture: BananaCaptureSchema.nullable(),
	captures: z.array(BananaCaptureSchema),
	recentEvents: z.array(LabRealWorldEventSchema),
	config: LabRuntimeConfigViewSchema
});
z.discriminatedUnion("type", [
	z.object({
		type: z.literal("hello"),
		schemaVersion: z.literal(SCHEMA_VERSION),
		ts: z.string(),
		snapshot: LabWorldSnapshotSchema
	}),
	z.object({
		type: z.literal("event"),
		ts: z.string(),
		event: LabRealWorldEventSchema
	}),
	z.object({
		type: z.literal("state"),
		ts: z.string(),
		snapshot: LabWorldSnapshotSchema
	}),
	z.object({
		type: z.literal("agent_notified"),
		ts: z.string(),
		eventId: z.string(),
		receipt: AgentDispatchReceiptSchema
	}),
	z.object({
		type: z.literal("config_updated"),
		ts: z.string(),
		config: LabRuntimeConfigViewSchema
	})
]);
const LabControlRequestSchema = z.discriminatedUnion("action", [
	z.object({ action: z.literal("start") }),
	z.object({ action: z.literal("pause") }),
	z.object({ action: z.literal("resume") }),
	z.object({ action: z.literal("reset") }),
	z.object({
		action: z.literal("set_speed"),
		speed: z.number().min(.25).max(8)
	}),
	z.object({
		action: z.literal("jump_stage"),
		stage: LabStageIdSchema
	}),
	z.object({
		action: z.literal("inject_anomaly"),
		kind: LabAnomalyKindSchema,
		well: z.string().min(2).max(4).optional()
	}),
	z.object({
		action: z.literal("resolve_alert"),
		alertId: z.string().min(1).optional(),
		kind: LabAnomalyKindSchema.optional(),
		note: z.string().max(500).optional()
	}),
	z.object({
		action: z.literal("reaspirate_well"),
		well: z.string().min(2).max(4),
		volumeUl: z.number().positive().max(1e3).optional(),
		replaceTip: z.boolean().optional()
	}),
	z.object({
		action: z.literal("stabilize_incubator"),
		targetTempC: z.number().min(4).max(60).optional(),
		targetCo2Pct: z.number().min(0).max(20).optional()
	}),
	z.object({
		action: z.literal("home_arm"),
		clearEstop: z.boolean().optional()
	}),
	z.object({
		action: z.literal("estop"),
		reason: z.string().max(300).optional()
	}),
	z.object({
		action: z.literal("focus_camera"),
		camera: BananaCameraSchema,
		well: z.string().min(2).max(4).nullable().optional()
	})
]);
const LabDispatchRequestSchema = z.object({
	mode: AgentDispatchModeSchema.default("followup"),
	sessionId: z.string().min(1).optional(),
	eventId: z.string().min(1).optional(),
	alertId: z.string().min(1).optional(),
	prompt: z.string().min(1).max(4e3).optional(),
	attachLatestImage: z.boolean().default(true),
	bypassCooldown: z.boolean().default(true)
});
const BananaGenerateRequestSchema = z.object({
	camera: BananaCameraSchema.default("overhead"),
	focusWell: z.string().min(2).max(4).nullable().optional(),
	prompt: z.string().min(1).max(2e3).optional(),
	caption: z.string().max(400).optional(),
	aspectRatio: z.enum([
		"16:9",
		"4:3",
		"1:1"
	]).default("16:9"),
	forcePresetFallback: z.boolean().default(false),
	notifyAgent: z.boolean().default(false)
});
const LabConfigPatchSchema = z.object({
	autoCallAgent: z.boolean().optional(),
	wakeupCooldownMs: z.number().int().min(0).max(3e5).optional(),
	boundSessionId: z.string().min(1).nullable().optional(),
	bananaModel: z.string().min(1).max(120).optional(),
	bananaApiBaseUrl: z.string().url().optional()
});
// src/host/agent-bridge.ts
const CONTEXT_SUMMARY_MAX_CHARS = 120;
function deepFreeze(value) {
	if (value === null || typeof value !== "object") return value;
	if (Object.isFrozen(value)) return value;
	Object.freeze(value);
	for (const prop of Object.values(value)) deepFreeze(prop);
	return value;
}
function boundSummary(summary) {
	const singleLine = summary.replace(/\s+/g, " ").trim();
	if (singleLine.length <= CONTEXT_SUMMARY_MAX_CHARS) return singleLine;
	return `${singleLine.slice(0, 119)}…`;
}
/**
* Construct an immutable DSH-compatible `UserMessage` matching
* `@deepseek-ai/dsh-llm`'s `createUserMessage` contract.
*/
function createImmutableUserMessage(content, summary) {
	return deepFreeze(structuredClone({
		id: randomUUID(),
		role: "user",
		content: [...content],
		source: {
			kind: PLUGIN_ID,
			form: "notice",
			summary: boundSummary(summary)
		}
	}));
}
function extractCooldownKey(event) {
	const code = typeof event.payload.code === "string" ? event.payload.code : void 0;
	if (code) return `alert:${code}`;
	return `${event.category}:${event.stage}`;
}
function formatInjectText(event) {
	const lines = [`[Transo Lab Live Real-World Notice] ${event.summary}`, `Stage: ${event.stage} | Device: ${event.device} | Category: ${event.category} | Severity: ${event.severity}`];
	if (event.media) lines.push(`Optical Capture (${event.media.source}, ${event.media.camera}${event.media.focusWell ? `, well ${event.media.focusWell}` : ""}): ${event.media.caption} [localPath: ${event.media.localPath}]`);
	lines.push("```json");
	lines.push(JSON.stringify(event, null, 2));
	lines.push("```");
	return lines.join("\n");
}
function formatWakeupText(event, media, customPrompt) {
	const lines = [
		`[Transo Lab Live Real-World Event — Action Required]`,
		`Summary: ${event.summary}`,
		`Run: ${event.runId} | Stage: ${event.stage} | Device: ${event.device} | Severity: ${event.severity}`
	];
	const recommendedTool = typeof event.payload.recommendedTool === "string" ? event.payload.recommendedTool : void 0;
	const recommendedArgs = event.payload.recommendedArgs;
	if (recommendedTool) lines.push(`Recommended Action: call \`${recommendedTool}\` with ${JSON.stringify(recommendedArgs ?? {})}`);
	if (media) {
		lines.push(`Nano Banana 3 Optical Frame: camera=${media.camera}, focusWell=${media.focusWell ?? "none"}, source=${media.source}, model=${media.model}`);
		lines.push(`Visual Caption: ${media.caption}`);
		lines.push(`Local Image Path: ${media.localPath}`);
	}
	if (customPrompt && customPrompt.trim().length > 0) lines.push(`Operator Instruction: ${customPrompt.trim()}`);
	lines.push("Guidance: Inspect the live Real-World JSON telemetry below (and attached optical capture if present), verify state via `lab_live_get_status` if needed, and execute autonomous recovery using `lab_live_command_arm`, `lab_live_adjust_telemetry`, `lab_live_control_run`, or `lab_live_capture_banana`.");
	lines.push("```json");
	lines.push(JSON.stringify(event, null, 2));
	lines.push("```");
	return lines.join("\n");
}
/**
* Bridges `LabLiveSimulator` Real-World JSON events into DSH's live Agent registry
* (`ctx.agents`), with tiered `stream_only` / `inject` / `wakeup` policies,
* per-alert-code cooldowns, and multimodal Nano Banana 3 image admission.
*/
var AgentBridge = class {
	banana;
	logger;
	now;
	onReceiptUpdate;
	agents;
	llm;
	attachments;
	autoCallAgent;
	wakeupCooldownMs;
	boundSessionId = null;
	lastWakeupByKey = /* @__PURE__ */ new Map();
	notifiedListeners = /* @__PURE__ */ new Set();
	configListeners = /* @__PURE__ */ new Set();
	constructor(options) {
		this.banana = options.banana;
		this.autoCallAgent = options.autoCallAgent ?? true;
		this.wakeupCooldownMs = options.wakeupCooldownMs ?? 5e3;
		this.agents = options.agents;
		this.llm = options.llm;
		this.attachments = options.attachments;
		this.logger = options.logger;
		this.now = options.now ?? (() => Date.now());
		this.onReceiptUpdate = options.onReceiptUpdate;
	}
	setAgentRegistry(registry) {
		this.agents = registry;
		this.notifyConfigUpdated();
	}
	setLlmService(llm) {
		this.llm = llm;
	}
	setAttachmentService(attachments) {
		this.attachments = attachments;
	}
	onAgentNotified(listener) {
		this.notifiedListeners.add(listener);
		return () => {
			this.notifiedListeners.delete(listener);
		};
	}
	onConfigUpdated(listener) {
		this.configListeners.add(listener);
		return () => {
			this.configListeners.delete(listener);
		};
	}
	/** Called by DSH `agent/created` listener. */
	handleAgentCreated(agent) {
		if (this.boundSessionId === null) this.boundSessionId = agent.id;
		this.notifyConfigUpdated();
	}
	/** Called by DSH `agent/disposed` listener. */
	handleAgentDisposed(agent) {
		if (this.boundSessionId === agent.id) {
			const remaining = this.listLiveAgents().filter((item) => item.id !== agent.id);
			this.boundSessionId = remaining.length > 0 ? remaining[remaining.length - 1].id : null;
		}
		this.notifyConfigUpdated();
	}
	setBoundSessionId(sessionId) {
		const normalized = typeof sessionId === "string" && sessionId.trim().length > 0 ? sessionId.trim() : null;
		if (this.boundSessionId === normalized) return;
		this.boundSessionId = normalized;
		this.notifyConfigUpdated();
	}
	updateConfig(patch) {
		if (patch.autoCallAgent !== void 0) this.autoCallAgent = patch.autoCallAgent;
		if (patch.wakeupCooldownMs !== void 0) this.wakeupCooldownMs = Math.max(0, Math.min(3e5, Math.round(patch.wakeupCooldownMs)));
		if (patch.boundSessionId !== void 0) this.boundSessionId = patch.boundSessionId;
		if (patch.bananaModel !== void 0 || patch.bananaApiBaseUrl !== void 0 || patch.bananaApiKey !== void 0) this.banana.updateConfig({
			model: patch.bananaModel,
			apiBaseUrl: patch.bananaApiBaseUrl,
			apiKey: patch.bananaApiKey
		});
		const view = this.getConfigView();
		this.notifyConfigUpdated(view);
		return view;
	}
	listLiveAgents() {
		if (!this.agents || typeof this.agents.list !== "function") return [];
		try {
			return this.agents.list();
		} catch {
			return [];
		}
	}
	getConfigView() {
		const live = this.listLiveAgents();
		return {
			autoCallAgent: this.autoCallAgent,
			wakeupCooldownMs: this.wakeupCooldownMs,
			bananaModel: this.banana.getModel(),
			bananaApiBaseUrl: this.banana.getApiBaseUrl(),
			bananaLiveConfigured: this.banana.isLiveConfigured(),
			boundSessionId: this.boundSessionId,
			liveAgentCount: live.length,
			availableSessionIds: live.map((agent) => agent.id)
		};
	}
	resolveTargetAgent(explicitSessionId) {
		if (!this.agents) return void 0;
		if (explicitSessionId) {
			const explicit = this.agents.get(explicitSessionId);
			if (explicit) return explicit;
		}
		if (this.boundSessionId) {
			const bound = this.agents.get(this.boundSessionId);
			if (bound) return bound;
		}
		const live = this.listLiveAgents();
		return live.length > 0 ? live[live.length - 1] : void 0;
	}
	notifyConfigUpdated(view) {
		if (this.configListeners.size === 0) return;
		const payload = view ?? this.getConfigView();
		for (const listener of this.configListeners) try {
			listener(payload);
		} catch {}
	}
	publishReceipt(eventId, receipt) {
		try {
			this.onReceiptUpdate?.(eventId, receipt);
		} catch {}
		for (const listener of this.notifiedListeners) try {
			listener(eventId, receipt);
		} catch {}
		return receipt;
	}
	async canAttachImageForAgent(agent) {
		if (!this.attachments || typeof this.attachments.admitPromptContent !== "function") return false;
		const selection = agent.model?.current?.();
		if (!selection || !this.llm || typeof this.llm.resolveModelInfo !== "function") return false;
		try {
			const info = await this.llm.resolveModelInfo(selection.provider, selection.model);
			return Array.isArray(info?.inputModalities) && info.inputModalities.includes("image");
		} catch (error) {
			this.logger?.warn("resolveModelInfo(%s, %s) failed; falling back to text-only dispatch: %s", selection.provider, selection.model, error instanceof Error ? error.message : String(error));
			return false;
		}
	}
	async preparePromptContent(agent, text, media, attachImage) {
		const fallback = {
			content: [{
				type: "text",
				text
			}],
			imageAttached: false
		};
		if (!attachImage || !media) return fallback;
		if (!await this.canAttachImageForAgent(agent) || !this.attachments?.admitPromptContent) return fallback;
		try {
			const asset = await this.banana.readAssetBytes(media.assetId);
			if (!asset || asset.bytes.byteLength === 0) return fallback;
			const base64 = asset.bytes.toString("base64");
			const admitted = await this.attachments.admitPromptContent([{
				type: "text",
				text
			}, {
				type: "image",
				mediaType: asset.mimeType,
				data: base64,
				name: asset.filename
			}]);
			if (!Array.isArray(admitted) || admitted.length === 0) return fallback;
			return {
				content: admitted,
				imageAttached: admitted.some((part) => part.type === "image")
			};
		} catch (error) {
			this.logger?.warn("Multimodal image admission failed for asset \"%s\"; falling back to text-only wakeup: %s", media.assetId, error instanceof Error ? error.message : String(error));
			return fallback;
		}
	}
	/**
	* Automatically route a simulator event according to its `dispatchPolicy`.
	* Returns `null` for `stream_only` events unless overridden via `options.mode`.
	*/
	async handleEvent(event, options = {}) {
		const effectivePolicy = options.mode !== void 0 ? options.mode === "inject" ? "inject" : "wakeup" : event.dispatchPolicy;
		if (effectivePolicy === "stream_only") return null;
		const mode = options.mode ?? (effectivePolicy === "inject" ? "inject" : "followup");
		const at = new Date(this.now()).toISOString();
		if (mode === "inject") {
			const agent = this.resolveTargetAgent(options.sessionId);
			if (!agent) return this.publishReceipt(event.eventId, {
				status: "no_session",
				mode: "inject",
				imageAttached: false,
				at,
				detail: "No live DSH Main Agent session available for context injection."
			});
			const message = createImmutableUserMessage([{
				type: "text",
				text: options.customPrompt ? `${formatInjectText(event)}\n\nOperator Note: ${options.customPrompt.trim()}` : formatInjectText(event)
			}], event.summary);
			try {
				agent.inject(message);
				return this.publishReceipt(event.eventId, {
					status: "injected",
					sessionId: agent.id,
					mode: "inject",
					imageAttached: false,
					at,
					detail: `Injected real-world notice into agent "${agent.id}".`
				});
			} catch (error) {
				return this.publishReceipt(event.eventId, {
					status: "failed",
					sessionId: agent.id,
					mode: "inject",
					imageAttached: false,
					at,
					detail: error instanceof Error ? error.message : String(error)
				});
			}
		}
		const bypassManualGate = options.bypassManualGate === true || options.force === true;
		if (!this.autoCallAgent && !bypassManualGate) return this.publishReceipt(event.eventId, {
			status: "skipped_manual",
			mode,
			imageAttached: false,
			at,
			detail: "Auto-call Agent is disabled (manual dispatch mode)."
		});
		const cooldownKey = extractCooldownKey(event);
		const bypassCooldown = options.bypassCooldown === true || options.force === true;
		const currentMs = this.now();
		const lastMs = this.lastWakeupByKey.get(cooldownKey);
		if (!bypassCooldown && this.wakeupCooldownMs > 0 && lastMs !== void 0 && currentMs - lastMs < this.wakeupCooldownMs) {
			const remainingMs = this.wakeupCooldownMs - (currentMs - lastMs);
			return this.publishReceipt(event.eventId, {
				status: "skipped_cooldown",
				mode,
				imageAttached: false,
				at,
				detail: `Cooldown active for ${cooldownKey} (${remainingMs} ms remaining).`
			});
		}
		const agent = this.resolveTargetAgent(options.sessionId);
		if (!agent) return this.publishReceipt(event.eventId, {
			status: "no_session",
			mode,
			imageAttached: false,
			at,
			detail: "No live DSH Main Agent session available to wake."
		});
		const media = options.mediaOverride !== void 0 ? options.mediaOverride : event.media ?? null;
		const text = formatWakeupText(event, media, options.customPrompt);
		const prepared = await this.preparePromptContent(agent, text, media, options.attachImage !== false);
		const message = createImmutableUserMessage(prepared.content, event.summary);
		try {
			if (mode === "steer") agent.steer(message);
			else agent.followup(message);
			this.lastWakeupByKey.set(cooldownKey, currentMs);
			return this.publishReceipt(event.eventId, {
				status: "woken",
				sessionId: agent.id,
				mode,
				imageAttached: prepared.imageAttached,
				at,
				detail: `Woke Main Agent "${agent.id}" via ${mode}${prepared.imageAttached ? " with Nano Banana 3 image" : " (text-only)"}.`
			});
		} catch (error) {
			return this.publishReceipt(event.eventId, {
				status: "failed",
				sessionId: agent.id,
				mode,
				imageAttached: prepared.imageAttached,
				at,
				detail: error instanceof Error ? error.message : String(error)
			});
		}
	}
	/**
	* Manually dispatch a specific event, alert, or live snapshot summary from the Right Panel
	* directly into the bound left-side DSH Main Agent.
	*/
	async dispatchManual(request, snapshot, resolveEvent) {
		let targetEvent;
		if (request.eventId) targetEvent = resolveEvent?.(request.eventId) ?? snapshot.recentEvents.find((e) => e.eventId === request.eventId);
		if (!targetEvent && request.alertId) targetEvent = [...snapshot.recentEvents].reverse().find((e) => e.payload.alertId === request.alertId);
		if (!targetEvent) {
			const activeAlert = snapshot.alerts.find((a) => a.active);
			const now = new Date(this.now()).toISOString();
			targetEvent = {
				schemaVersion: SCHEMA_VERSION,
				eventId: `manual-${snapshot.runId}-${randomUUID().slice(0, 6)}`,
				seq: (snapshot.recentEvents.at(-1)?.seq ?? 0) + 1,
				ts: now,
				runId: snapshot.runId,
				stage: snapshot.stage,
				device: activeAlert?.device ?? "lab-controller",
				category: activeAlert ? "alert" : "agent",
				severity: activeAlert ? activeAlert.severity : "info",
				dispatchPolicy: request.mode === "inject" ? "inject" : "wakeup",
				summary: activeAlert ? `Operator dispatched active alert [${activeAlert.code}]: ${activeAlert.title}` : `Operator dispatched live workstation snapshot (${snapshot.stage}, ${snapshot.completedWells}/96 wells, ${snapshot.telemetry.incubatorTempC}°C).`,
				payload: {
					eventType: "manual_snapshot_dispatch",
					stage: snapshot.stage,
					completedWells: snapshot.completedWells,
					arm: snapshot.arm,
					telemetry: snapshot.telemetry,
					activeAlerts: snapshot.alerts.filter((a) => a.active),
					...activeAlert ? {
						alertId: activeAlert.alertId,
						code: activeAlert.code,
						recommendedTool: activeAlert.recommendedTool,
						recommendedArgs: activeAlert.recommendedArgs
					} : {}
				},
				...request.attachLatestImage && snapshot.latestCapture ? { media: snapshot.latestCapture } : {}
			};
		}
		const mediaOverride = request.attachLatestImage ? targetEvent.media ?? snapshot.latestCapture ?? null : null;
		return await this.handleEvent(targetEvent, {
			mode: request.mode,
			sessionId: request.sessionId,
			bypassCooldown: request.force ?? request.bypassCooldown,
			bypassManualGate: true,
			attachImage: request.attachLatestImage,
			mediaOverride,
			customPrompt: request.prompt
		}) ?? {
			status: "failed",
			mode: request.mode,
			imageAttached: false,
			at: new Date(this.now()).toISOString(),
			detail: "Manual dispatch did not produce a receipt."
		};
	}
};
// src/host/banana.ts
const ASSET_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const DEFAULT_LIVE_TIMEOUT_MS = 2e4;
const DEFAULT_CAPTURES_SUBDIR = "captures";
const BUILTIN_PRESET_CATALOG = [
	{
		id: "workstation-overview",
		filename: "workstation-overview.jpg",
		mimeType: "image/jpeg",
		camera: "overhead",
		focusWell: null,
		width: 1344,
		height: 756,
		caption: "Automated 8-channel robotic liquid-handling workstation overhead calibration view",
		prompt: "Photorealistic angled overhead optical camera view of a precision automated biotech liquid-handling robotic gantry workstation inside a cleanroom wet lab with 8-channel pipettor head, tip racks, reagent reservoirs, and 96-well SBS microplate."
	},
	{
		id: "plate-dispensing",
		filename: "plate-dispensing.jpg",
		mimeType: "image/jpeg",
		camera: "overhead",
		focusWell: null,
		width: 1344,
		height: 756,
		caption: "96-well ELISA microplate active gradient dispensing capture",
		prompt: "Photorealistic macro overhead optical inspection camera view of a transparent 96-well ELISA microplate mid-dispensing with an 8-channel pipette head and clear-to-amber-and-teal reagent gradient."
	},
	{
		id: "well-bubble-anomaly",
		filename: "well-bubble-anomaly.jpg",
		mimeType: "image/jpeg",
		camera: "well_closeup",
		focusWell: "C4",
		width: 1344,
		height: 756,
		caption: "Well C4 high-magnification QC capture: trapped air bubble & meniscus shortfall",
		prompt: "High-magnification optical quality-control camera close-up of a transparent 96-well microplate centered on well C4 showing an air bubble trapped on the liquid meniscus and noticeably lower fill volume compared to adjacent wells."
	},
	{
		id: "incubator-telemetry-view",
		filename: "incubator-telemetry-view.jpg",
		mimeType: "image/jpeg",
		camera: "incubator",
		focusWell: null,
		width: 1344,
		height: 756,
		caption: "Automated CO2 microplate incubator chamber optical telemetry view",
		prompt: "Photorealistic interior camera view inside a stainless-steel automated CO2 microplate incubator chamber holding a 96-well assay plate on a heated carrier shelf with cyan optical sensor LEDs."
	},
	{
		id: "plate-fluorescence-scan",
		filename: "plate-fluorescence-scan.jpg",
		mimeType: "image/jpeg",
		camera: "plate_scan",
		focusWell: null,
		width: 1344,
		height: 756,
		caption: "96-well ELISA & fluorescence microplate reader dose-response optical scan",
		prompt: "High-contrast overhead microplate reader optical imaging capture of a 96-well ELISA and fluorescence assay plate illuminated from below showing a column-wise dose-response fluorescence gradient."
	},
	{
		id: "arm-torque-hold",
		filename: "arm-torque-hold.jpg",
		mimeType: "image/jpeg",
		camera: "arm_closeup",
		focusWell: null,
		width: 1344,
		height: 756,
		caption: "Robotic gantry Z-axis actuator halted in torque safety-stop hold",
		prompt: "Close-up industrial camera view of a precision automated liquid-handling robotic arm Z-axis actuator head halted in protective torque safety stop above a 96-tip rack with amber warning ring LED."
	}
];
/** Check whether a raw asset id is strictly safe (no path traversal or separators). */
function isValidAssetId(assetId) {
	if (assetId.length === 0 || assetId.length > 128) return false;
	if (assetId.includes("..") || assetId.includes("/") || assetId.includes("\\") || assetId.includes("\0")) return false;
	return ASSET_ID_PATTERN.test(assetId);
}
/** Verify a resolved filesystem path remains strictly inside its base directory. */
function isContainedPath(baseDir, candidatePath) {
	const rel = relative(baseDir, candidatePath);
	return rel.length > 0 && !rel.startsWith("..") && !isAbsolute(rel);
}
function resolveDefaultAssetsDir() {
	const moduleDir = dirname(fileURLToPath(import.meta.url));
	const candidates = [
		resolve(moduleDir, "../assets/banana"),
		resolve(moduleDir, "../../assets/banana"),
		resolve(process.cwd(), "assets/banana")
	];
	for (const dir of candidates) if (existsSync(dir)) return dir;
	return candidates[1] ?? resolve(process.cwd(), "assets/banana");
}
function resolveDefaultDataDir() {
	return resolve(homedir(), ".dsh", "plugin-data", PLUGIN_ID);
}
function sanitizeKey(value) {
	if (typeof value !== "string") return void 0;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : void 0;
}
function parseManifestEntries(assetsDir, logger) {
	const manifestPath = resolve(assetsDir, "manifest.json");
	if (!existsSync(manifestPath)) return [...BUILTIN_PRESET_CATALOG];
	try {
		const raw = JSON.parse(readFileSync(manifestPath, "utf8"));
		if (!Array.isArray(raw.assets) || raw.assets.length === 0) return [...BUILTIN_PRESET_CATALOG];
		const parsed = [];
		for (const item of raw.assets) {
			if (typeof item !== "object" || item === null) continue;
			const record = item;
			const id = typeof record.id === "string" ? record.id : "";
			const filename = typeof record.filename === "string" ? record.filename : "";
			const cameraResult = BananaCameraSchema.safeParse(record.camera);
			const mimeResult = BananaCaptureMimeTypeSchema.safeParse(record.mimeType ?? "image/jpeg");
			if (!isValidAssetId(id) || !isValidAssetId(filename) || !cameraResult.success || !mimeResult.success) continue;
			const width = typeof record.width === "number" && Number.isInteger(record.width) && record.width > 0 ? record.width : 1344;
			const height = typeof record.height === "number" && Number.isInteger(record.height) && record.height > 0 ? record.height : 756;
			const focusWell = typeof record.focusWell === "string" ? record.focusWell : null;
			const caption = typeof record.caption === "string" && record.caption.length > 0 ? record.caption : id;
			const prompt = typeof record.prompt === "string" && record.prompt.length > 0 ? record.prompt : caption;
			parsed.push({
				id,
				filename,
				mimeType: mimeResult.data,
				camera: cameraResult.data,
				focusWell,
				width,
				height,
				caption,
				prompt
			});
		}
		return parsed.length > 0 ? parsed : [...BUILTIN_PRESET_CATALOG];
	} catch (error) {
		logger?.warn("Failed to load Banana 3 manifest from %s, falling back to built-in catalog: %s", manifestPath, error instanceof Error ? error.message : String(error));
		return [...BUILTIN_PRESET_CATALOG];
	}
}
function defaultDimensionsForAspect(aspectRatio) {
	switch (aspectRatio) {
		case "4:3": return {
			width: 1280,
			height: 960
		};
		case "1:1": return {
			width: 1024,
			height: 1024
		};
		default: return {
			width: 1344,
			height: 756
		};
	}
}
function sniffImageDimensions(bytes, mimeType) {
	if (mimeType === "image/png" && bytes.length >= 24) {
		if (bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71) {
			const width = bytes.readUInt32BE(16);
			const height = bytes.readUInt32BE(20);
			if (width > 0 && height > 0) return {
				width,
				height
			};
		}
	}
	if (mimeType === "image/jpeg" && bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216) {
		let offset = 2;
		while (offset + 9 < bytes.length) {
			if (bytes[offset] !== 255) break;
			const marker = bytes[offset + 1];
			if (marker === void 0) break;
			offset += 2;
			if (marker === 216 || marker === 217) continue;
			const length = bytes.readUInt16BE(offset);
			if (length < 2 || offset + length > bytes.length) break;
			if ((marker >= 192 && marker <= 195 || marker >= 197 && marker <= 199 || marker >= 201 && marker <= 203 || marker >= 205 && marker <= 207) && offset + 7 < bytes.length) {
				const height = bytes.readUInt16BE(offset + 3);
				const width = bytes.readUInt16BE(offset + 5);
				if (width > 0 && height > 0) return {
					width,
					height
				};
			}
			offset += length;
		}
	}
	return null;
}
function buildLivePrompt(request) {
	const custom = request.prompt?.trim() || request.promptHint?.trim();
	if (custom) return `${custom} Crisp photorealistic cleanroom scientific wet-lab optical camera photograph, no watermarks or fake UI overlays.`;
	const wellSuffix = request.focusWell ? ` focused clearly on well ${request.focusWell}` : "";
	switch (request.camera) {
		case "well_closeup": return `High-magnification optical quality-control camera close-up of a transparent 96-well ELISA microplate${wellSuffix}, crisp liquid meniscus lighting, authentic biotech machine-vision photography.`;
		case "incubator": return "Photorealistic interior camera view inside a stainless-steel automated CO2 microplate incubator holding a 96-well assay plate with cyan optical sensor LEDs.";
		case "plate_scan": return "High-contrast overhead microplate reader fluorescence scan of a 96-well ELISA plate illuminated from below showing a column-wise dose-response gradient.";
		case "arm_closeup": return "Close-up industrial optical camera view of an 8-channel automated liquid-handling robotic gantry Z-axis pipettor head over a 96-tip rack in a biotech cleanroom.";
		default: return `Photorealistic overhead optical camera view of an automated 8-channel liquid-handling wet-lab workstation with 96-well microplate${wellSuffix}, sterile tip racks, and reagent troughs.`;
	}
}
function parseGeminiGenerateResponse(json) {
	if (typeof json !== "object" || json === null) return null;
	const root = json;
	const candidates = Array.isArray(root.candidates) ? root.candidates : [];
	let foundBytes;
	let foundMime;
	const textParts = [];
	for (const candidate of candidates) {
		if (typeof candidate !== "object" || candidate === null) continue;
		const content = candidate.content;
		if (typeof content !== "object" || content === null) continue;
		const parts = Array.isArray(content.parts) ? content.parts : [];
		for (const part of parts) {
			if (typeof part !== "object" || part === null) continue;
			const record = part;
			if (typeof record.text === "string" && record.text.trim().length > 0) textParts.push(record.text.trim());
			const inline = record.inlineData ?? record.inline_data;
			if (inline && typeof inline === "object" && !foundBytes) {
				const rawMime = typeof inline.mimeType === "string" ? inline.mimeType : typeof inline.mime_type === "string" ? inline.mime_type : "";
				const rawData = typeof inline.data === "string" ? inline.data.trim() : "";
				const mimeParsed = BananaCaptureMimeTypeSchema.safeParse(rawMime);
				if (mimeParsed.success && rawData.length > 0) {
					const decoded = Buffer.from(rawData, "base64");
					if (decoded.byteLength > 0) {
						foundBytes = decoded;
						foundMime = mimeParsed.data;
					}
				}
			}
		}
	}
	if (!foundBytes || !foundMime) return null;
	const captionText = textParts.join(" ").slice(0, 240).trim();
	return {
		bytes: foundBytes,
		mimeType: foundMime,
		captionText: captionText.length > 0 ? captionText : void 0
	};
}
/**
* Serves pre-generated Google Nano Banana 3 laboratory captures and supports
* optional runtime live generation via Gemini's `:generateContent` image API
* with automatic fallback to the closest pre-generated preset asset.
*/
var Banana3ContentService = class {
	assetsDir;
	capturesDir;
	presets;
	presetById = /* @__PURE__ */ new Map();
	presetByFilename = /* @__PURE__ */ new Map();
	liveCaptures = /* @__PURE__ */ new Map();
	model;
	apiBaseUrl;
	configApiKey;
	runtimeApiKey;
	timeoutMs;
	fetchImpl;
	getEnvApiKey;
	logger;
	constructor(options = {}) {
		this.assetsDir = options.assetsDir ?? resolveDefaultAssetsDir();
		const baseDataDir = options.dataDir ?? resolveDefaultDataDir();
		this.capturesDir = resolve(baseDataDir, DEFAULT_CAPTURES_SUBDIR);
		this.model = options.model?.trim() || "gemini-nano-banana-3";
		this.apiBaseUrl = (options.apiBaseUrl?.trim() || "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, "");
		this.configApiKey = sanitizeKey(options.apiKey);
		this.timeoutMs = options.timeoutMs ?? DEFAULT_LIVE_TIMEOUT_MS;
		this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
		this.getEnvApiKey = options.getEnvApiKey ?? (() => process.env.GEMINI_API_KEY);
		this.logger = options.logger;
		this.presets = parseManifestEntries(this.assetsDir, this.logger);
		for (const entry of this.presets) {
			this.presetById.set(entry.id, entry);
			this.presetByFilename.set(entry.filename, entry);
		}
	}
	getModel() {
		return this.model;
	}
	getApiBaseUrl() {
		return this.apiBaseUrl;
	}
	/** Whether a live Gemini/Banana 3 API key is configured (never exposes raw key). */
	isLiveConfigured() {
		return this.resolveApiKey() !== void 0;
	}
	setRuntimeApiKey(apiKey) {
		this.runtimeApiKey = sanitizeKey(apiKey);
	}
	updateConfig(patch) {
		if (typeof patch.model === "string" && patch.model.trim().length > 0) this.model = patch.model.trim();
		if (typeof patch.apiBaseUrl === "string" && patch.apiBaseUrl.trim().length > 0) this.apiBaseUrl = patch.apiBaseUrl.trim().replace(/\/+$/, "");
		if (patch.apiKey !== void 0) this.setRuntimeApiKey(patch.apiKey);
	}
	listPresets() {
		return this.presets;
	}
	resolveApiKey() {
		return this.runtimeApiKey ?? this.configApiKey ?? sanitizeKey(this.getEnvApiKey());
	}
	selectBestPreset(request) {
		if (request.presetId) {
			const exact = this.presetById.get(request.presetId);
			if (exact) return exact;
		}
		if (request.camera === "well_closeup") return this.presetById.get("well-bubble-anomaly") ?? this.presets[0];
		if (request.camera === "incubator") return this.presetById.get("incubator-telemetry-view") ?? this.presets[0];
		if (request.camera === "plate_scan") return this.presetById.get("plate-fluorescence-scan") ?? this.presets[0];
		if (request.camera === "arm_closeup") return this.presetById.get("arm-torque-hold") ?? this.presets[0];
		if (request.stage === "STAGE_2_ASPIRATE_DISPENSE" || request.stage === "STAGE_3_MIX_TRANSFER") return this.presetById.get("plate-dispensing") ?? this.presets[0];
		if (request.stage === "STAGE_4_INCUBATION_TELEMETRY") return this.presetById.get("incubator-telemetry-view") ?? this.presets[0];
		if (request.stage === "STAGE_5_PLATE_SCAN" || request.stage === "COMPLETED") return this.presetById.get("plate-fluorescence-scan") ?? this.presets[0];
		return this.presetById.get("workstation-overview") ?? this.presets[0];
	}
	/** Build a `BananaCapture` pointing at a verified pre-generated Nano Banana 3 preset. */
	getPresetCapture(presetIdOrCamera, overrides) {
		const preset = this.presetById.get(presetIdOrCamera) ?? this.selectBestPreset({
			camera: BananaCameraSchema.safeParse(presetIdOrCamera).success ? presetIdOrCamera : overrides?.camera,
			focusWell: overrides?.focusWell,
			stage: overrides?.stage
		});
		const localPath = resolve(this.assetsDir, preset.filename);
		return BananaCaptureSchema.parse({
			assetId: preset.id,
			url: `${ROUTES.asset}?id=${encodeURIComponent(preset.id)}`,
			localPath,
			source: "banana-preset",
			model: this.model,
			camera: overrides?.camera ?? preset.camera,
			focusWell: overrides?.focusWell !== void 0 ? overrides.focusWell : preset.focusWell,
			caption: overrides?.caption?.trim() || preset.caption,
			prompt: overrides?.prompt?.trim() || preset.prompt,
			width: preset.width,
			height: preset.height,
			mimeType: preset.mimeType,
			capturedAt: (/* @__PURE__ */ new Date()).toISOString()
		});
	}
	/**
	* Capture a live Nano Banana 3 image via Google Generative Language API when configured,
	* falling back seamlessly to the closest pre-generated Nano Banana asset on missing key or error.
	*/
	async capture(request) {
		const fallbackPreset = this.selectBestPreset({
			presetId: request.presetId,
			camera: request.camera,
			focusWell: request.focusWell,
			stage: request.stage
		});
		const fallback = () => this.getPresetCapture(fallbackPreset.id, {
			camera: request.camera,
			focusWell: request.focusWell !== void 0 ? request.focusWell : fallbackPreset.focusWell,
			caption: request.caption,
			prompt: request.prompt ?? request.promptHint,
			stage: request.stage
		});
		const apiKey = this.resolveApiKey();
		if (request.forcePresetFallback === true || apiKey === void 0) return fallback();
		const prompt = buildLivePrompt(request);
		const endpoint = `${this.apiBaseUrl}/models/${encodeURIComponent(this.model)}:generateContent`;
		const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
		const signal = request.signal ? AbortSignal.any([request.signal, timeoutSignal]) : timeoutSignal;
		try {
			const response = await this.fetchImpl(endpoint, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					"x-goog-api-key": apiKey
				},
				body: JSON.stringify({
					contents: [{
						role: "user",
						parts: [{ text: prompt }]
					}],
					generationConfig: { responseModalities: ["TEXT", "IMAGE"] }
				}),
				signal
			});
			if (!response.ok) {
				this.logger?.warn("Banana 3 live capture HTTP %d for model %s; falling back to preset \"%s\"", response.status, this.model, fallbackPreset.id);
				return fallback();
			}
			const parsed = parseGeminiGenerateResponse(await response.json());
			if (!parsed) {
				this.logger?.warn("Banana 3 live capture returned no inlineData image; falling back to preset \"%s\"", fallbackPreset.id);
				return fallback();
			}
			const ext = parsed.mimeType === "image/png" ? "png" : "jpg";
			const suffix = randomBytes(4).toString("hex");
			const assetId = `live-${request.camera}-${Date.now()}-${suffix}`;
			const filename = `${assetId}.${ext}`;
			await mkdir(this.capturesDir, { recursive: true });
			const localPath = resolve(this.capturesDir, filename);
			if (!isContainedPath(this.capturesDir, localPath)) return fallback();
			await writeFile(localPath, parsed.bytes);
			this.liveCaptures.set(assetId, {
				assetId,
				localPath,
				filename,
				mimeType: parsed.mimeType
			});
			const dims = sniffImageDimensions(parsed.bytes, parsed.mimeType) ?? defaultDimensionsForAspect(request.aspectRatio);
			return BananaCaptureSchema.parse({
				assetId,
				url: `${ROUTES.asset}?id=${encodeURIComponent(assetId)}`,
				localPath,
				source: "banana-live",
				model: this.model,
				camera: request.camera,
				focusWell: request.focusWell ?? null,
				caption: request.caption?.trim() || parsed.captionText || fallbackPreset.caption,
				prompt,
				width: dims.width,
				height: dims.height,
				mimeType: parsed.mimeType,
				capturedAt: (/* @__PURE__ */ new Date()).toISOString()
			});
		} catch (error) {
			this.logger?.warn("Banana 3 live capture failed (%s); falling back to preset \"%s\"", error instanceof Error ? error.message : String(error), fallbackPreset.id);
			return fallback();
		}
	}
	/**
	* Read verified binary image bytes for `/api/lab-live/asset?id=...` and
	* DSH multimodal prompt admission. Rejects path traversal and unknown ids.
	*/
	async readAssetBytes(assetId) {
		if (!isValidAssetId(assetId)) return null;
		const preset = this.presetById.get(assetId) ?? this.presetByFilename.get(assetId);
		if (preset) {
			const localPath = resolve(this.assetsDir, preset.filename);
			if (!isContainedPath(this.assetsDir, localPath)) return null;
			try {
				return {
					bytes: await readFile(localPath),
					mimeType: preset.mimeType,
					localPath,
					filename: preset.filename
				};
			} catch {
				return null;
			}
		}
		const live = this.liveCaptures.get(assetId);
		if (live) {
			if (!isContainedPath(this.capturesDir, live.localPath)) return null;
			try {
				return {
					bytes: await readFile(live.localPath),
					mimeType: live.mimeType,
					localPath: live.localPath,
					filename: live.filename
				};
			} catch {
				return null;
			}
		}
		const candidates = assetId.endsWith(".png") ? [{
			filename: assetId,
			mimeType: "image/png"
		}] : assetId.endsWith(".jpg") || assetId.endsWith(".jpeg") ? [{
			filename: assetId,
			mimeType: "image/jpeg"
		}] : [{
			filename: `${assetId}.jpg`,
			mimeType: "image/jpeg"
		}, {
			filename: `${assetId}.png`,
			mimeType: "image/png"
		}];
		for (const candidate of candidates) {
			const localPath = resolve(this.capturesDir, candidate.filename);
			if (!isContainedPath(this.capturesDir, localPath)) continue;
			try {
				return {
					bytes: await readFile(localPath),
					mimeType: candidate.mimeType,
					localPath,
					filename: candidate.filename
				};
			} catch {}
		}
		return null;
	}
};
// src/host/routes.ts
const DEFAULT_SSE_HEARTBEAT_MS = 15e3;
const encoder = new TextEncoder();
function jsonResponse(payload, status = 200) {
	return Response.json(payload, {
		status,
		headers: { "cache-control": "no-store" }
	});
}
async function parseJsonBody(request) {
	try {
		return {
			ok: true,
			value: await request.json()
		};
	} catch {
		return {
			ok: false,
			response: jsonResponse({
				ok: false,
				error: "Request body must be valid JSON"
			}, 400)
		};
	}
}
function createSseResponse(requestSignal, pluginSignal, heartbeatMs, initialFrames, subscribe) {
	const combined = AbortSignal.any([requestSignal, pluginSignal]);
	let closeStream;
	const stream = new ReadableStream({
		start(controller) {
			let closed = false;
			let heartbeat;
			let unsubscribe;
			const close = () => {
				if (closed) return;
				closed = true;
				if (heartbeat !== void 0) {
					clearInterval(heartbeat);
					heartbeat = void 0;
				}
				combined.removeEventListener("abort", close);
				unsubscribe?.();
				unsubscribe = void 0;
				try {
					controller.close();
				} catch {}
			};
			closeStream = close;
			const send = (message) => {
				if (closed) return;
				try {
					controller.enqueue(encoder.encode(`data: ${JSON.stringify(message)}\n\n`));
				} catch {
					close();
				}
			};
			if (combined.aborted) {
				close();
				return;
			}
			combined.addEventListener("abort", close, { once: true });
			heartbeat = setInterval(() => {
				if (closed) return;
				try {
					controller.enqueue(encoder.encode(": ping\n\n"));
				} catch {
					close();
				}
			}, heartbeatMs);
			heartbeat.unref();
			for (const frame of initialFrames()) send(frame);
			if (!closed) unsubscribe = subscribe(send);
		},
		cancel() {
			closeStream?.();
		}
	});
	return new Response(stream, {
		status: 200,
		headers: {
			"content-type": "text/event-stream; charset=utf-8",
			"cache-control": "no-cache, no-transform",
			connection: "keep-alive"
		}
	});
}
function asPlainObject(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? value : null;
}
/**
* Register all 7 exact-path HTTP & SSE routes for `@transo/transo-lab-live`
* on the DSH Host `connection.fetch` service.
*/
function registerRoutes(connection, deps) {
	const disposers = [];
	const subscribers = /* @__PURE__ */ new Set();
	const heartbeatMs = deps.sseHeartbeatMs ?? DEFAULT_SSE_HEARTBEAT_MS;
	const broadcast = (message) => {
		for (const send of subscribers) send(message);
	};
	const stopEvents = deps.simulator.onEvent((event) => {
		broadcast({
			type: "event",
			ts: (/* @__PURE__ */ new Date()).toISOString(),
			event
		});
	});
	const stopStates = deps.simulator.onState((snapshot) => {
		broadcast({
			type: "state",
			ts: (/* @__PURE__ */ new Date()).toISOString(),
			snapshot
		});
	});
	const stopNotified = deps.agentBridge.onAgentNotified((eventId, receipt) => {
		broadcast({
			type: "agent_notified",
			ts: (/* @__PURE__ */ new Date()).toISOString(),
			eventId,
			receipt
		});
	});
	const stopConfig = deps.agentBridge.onConfigUpdated((config) => {
		broadcast({
			type: "config_updated",
			ts: (/* @__PURE__ */ new Date()).toISOString(),
			config
		});
	});
	const mount = (path, methods, handler) => {
		disposers.push(connection.fetch.register({
			path,
			methods,
			requestBody: "buffered",
			fetch: async (request) => {
				try {
					return await handler(request);
				} catch (error) {
					return jsonResponse({
						ok: false,
						error: error instanceof Error ? error.message : String(error)
					}, 500);
				}
			}
		}));
	};
	mount(ROUTES.state, ["GET"], async () => {
		return jsonResponse(deps.simulator.getSnapshot());
	});
	mount(ROUTES.events, ["GET"], async (request) => {
		return createSseResponse(request.signal, deps.signal, heartbeatMs, () => {
			const ts = (/* @__PURE__ */ new Date()).toISOString();
			const snapshot = deps.simulator.getSnapshot();
			return [{
				type: "hello",
				schemaVersion: SCHEMA_VERSION,
				ts,
				snapshot
			}, {
				type: "state",
				ts,
				snapshot
			}];
		}, (send) => {
			subscribers.add(send);
			return () => {
				subscribers.delete(send);
			};
		});
	});
	mount(ROUTES.asset, ["GET"], async (request) => {
		const id = new URL(request.url, "http://localhost").searchParams.get("id");
		if (id === null || !isValidAssetId(id)) return jsonResponse({
			ok: false,
			error: "Invalid or missing asset id"
		}, 400);
		const asset = await deps.banana.readAssetBytes(id);
		if (!asset) return jsonResponse({
			ok: false,
			error: "Asset not found"
		}, 404);
		return new Response(new Uint8Array(asset.bytes), {
			status: 200,
			headers: {
				"content-type": asset.mimeType,
				"cache-control": "public, max-age=3600",
				"content-length": String(asset.bytes.byteLength)
			}
		});
	});
	mount(ROUTES.control, ["POST"], async (request) => {
		const body = await parseJsonBody(request);
		if (!body.ok) return body.response;
		const raw = asPlainObject(body.value);
		if (raw?.action === "step") {
			const result = deps.simulator.controlRun({ action: "step" });
			return jsonResponse({
				ok: result.ok,
				action: result.action,
				summary: result.summary,
				event: result.event,
				snapshot: result.snapshot
			});
		}
		if (raw?.action === "bind_session") {
			const sessionId = raw.sessionId === null || raw.sessionId === void 0 ? null : typeof raw.sessionId === "string" ? raw.sessionId : void 0;
			if (sessionId === void 0) return jsonResponse({
				ok: false,
				error: "sessionId must be a string or null"
			}, 400);
			deps.agentBridge.setBoundSessionId(sessionId);
			const snapshot = deps.simulator.getSnapshot();
			return jsonResponse({
				ok: true,
				action: "bind_session",
				boundSessionId: snapshot.config.boundSessionId,
				snapshot
			});
		}
		const parsed = LabControlRequestSchema.safeParse(body.value);
		if (!parsed.success) return jsonResponse({
			ok: false,
			error: "Invalid control request",
			issues: parsed.error.issues
		}, 400);
		const result = deps.simulator.controlRun(parsed.data);
		return jsonResponse({
			ok: result.ok,
			action: result.action,
			summary: result.summary,
			event: result.event,
			snapshot: result.snapshot
		});
	});
	mount(ROUTES.dispatch, ["POST"], async (request) => {
		const body = await parseJsonBody(request);
		if (!body.ok) return body.response;
		const parsed = LabDispatchRequestSchema.safeParse(body.value);
		if (!parsed.success) return jsonResponse({
			ok: false,
			error: "Invalid dispatch request",
			issues: parsed.error.issues
		}, 400);
		const raw = asPlainObject(body.value);
		const force = typeof raw?.force === "boolean" ? raw.force : void 0;
		const receipt = await deps.agentBridge.dispatchManual({
			...parsed.data,
			...force !== void 0 ? { force } : {}
		}, deps.simulator.getSnapshot(), (eventId) => deps.simulator.getEventById(eventId));
		return jsonResponse({
			ok: receipt.status === "woken" || receipt.status === "injected",
			receipt,
			snapshot: deps.simulator.getSnapshot()
		});
	});
	mount(ROUTES.bananaGenerate, ["POST"], async (request) => {
		const body = await parseJsonBody(request);
		if (!body.ok) return body.response;
		const parsed = BananaGenerateRequestSchema.safeParse(body.value);
		if (!parsed.success) return jsonResponse({
			ok: false,
			error: "Invalid Banana 3 capture request",
			issues: parsed.error.issues
		}, 400);
		const raw = asPlainObject(body.value);
		const promptHint = typeof raw?.promptHint === "string" && raw.promptHint.trim().length > 0 ? raw.promptHint.trim() : void 0;
		const { capture, event } = await deps.simulator.triggerCapture({
			camera: parsed.data.camera,
			focusWell: parsed.data.focusWell,
			prompt: parsed.data.prompt ?? promptHint,
			caption: parsed.data.caption,
			aspectRatio: parsed.data.aspectRatio,
			forcePresetFallback: parsed.data.forcePresetFallback,
			notifyAgent: parsed.data.notifyAgent,
			actor: "operator"
		});
		return jsonResponse({
			ok: true,
			capture,
			event,
			snapshot: deps.simulator.getSnapshot()
		});
	});
	mount(ROUTES.config, ["POST"], async (request) => {
		const body = await parseJsonBody(request);
		if (!body.ok) return body.response;
		const parsed = LabConfigPatchSchema.safeParse(body.value);
		if (!parsed.success) return jsonResponse({
			ok: false,
			error: "Invalid config patch",
			issues: parsed.error.issues
		}, 400);
		const raw = asPlainObject(body.value);
		let apiKeyPatch = {};
		if (raw) {
			const candidateKey = "bananaApiKey" in raw ? raw.bananaApiKey : "apiKey" in raw ? raw.apiKey : void 0;
			if (candidateKey === null || typeof candidateKey === "string") apiKeyPatch = { bananaApiKey: candidateKey };
		}
		return jsonResponse({
			ok: true,
			config: deps.agentBridge.updateConfig({
				...parsed.data,
				...apiKeyPatch
			}),
			snapshot: deps.simulator.getSnapshot()
		});
	});
	return () => {
		stopEvents();
		stopStates();
		stopNotified();
		stopConfig();
		subscribers.clear();
		for (const dispose of disposers) Promise.resolve(dispose()).catch(() => void 0);
	};
}
// src/host/simulator.ts
const MAX_RECENT_EVENTS = 300;
const MAX_TELEMETRY_HISTORY = 80;
const MAX_CAPTURES = 20;
const DEFAULT_BASE_TICK_MS = 650;
const PLATE_ORIGIN_X_MM = 180;
const PLATE_ORIGIN_Y_MM = 40;
const WELL_PITCH_MM = 9;
const TARGET_WELL_VOLUME_UL = 100;
const INCUBATOR_TEMP_THRESHOLD_C = 37.8;
const DISPENSE_GRADIENT_STOPS = [
	[
		215,
		243,
		249
	],
	[
		110,
		231,
		216
	],
	[
		245,
		194,
		107
	],
	[
		245,
		158,
		11
	]
];
const SCAN_GRADIENT_STOPS = [
	[
		16,
		38,
		66
	],
	[
		14,
		116,
		144
	],
	[
		20,
		184,
		166
	],
	[
		52,
		211,
		153
	]
];
function clamp(value, min, max) {
	return Math.max(min, Math.min(max, value));
}
function round(value, decimals = 2) {
	const factor = 10 ** decimals;
	const rounded = Math.round(value * factor) / factor;
	return Object.is(rounded, -0) ? 0 : rounded;
}
function rgbToHex(r, g, b) {
	const toHex = (n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0");
	return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}
function interpolateStops(t, stops) {
	const scaled = clamp(t, 0, 1) * (stops.length - 1);
	const idx = Math.min(Math.floor(scaled), stops.length - 2);
	const localT = scaled - idx;
	const start = stops[idx];
	const end = stops[idx + 1];
	return rgbToHex(start[0] + (end[0] - start[0]) * localT, start[1] + (end[1] - start[1]) * localT, start[2] + (end[2] - start[2]) * localT);
}
/** Normalize and validate an SBS 96-well identifier (`A1`–`H12`). */
function normalizeWellId(well) {
	if (typeof well !== "string") return null;
	const trimmed = well.trim().toUpperCase();
	const match = /^([A-H])(1[0-2]|[1-9])$/.exec(trimmed);
	if (!match) return null;
	return `${match[1]}${match[2]}`;
}
function wellCoordsMm(row, col, z) {
	const rowIndex = WELL_ROWS.indexOf(row);
	return {
		x: round(PLATE_ORIGIN_X_MM + (col - 1) * WELL_PITCH_MM, 1),
		y: round(PLATE_ORIGIN_Y_MM + rowIndex * WELL_PITCH_MM, 1),
		z: round(z, 1)
	};
}
function jointsFromTcp(tcp) {
	const j1 = round(clamp((tcp.x - 160) * .35, -75, 75), 1);
	const j2 = round(clamp((tcp.y - 72) * .48, -55, 55), 1);
	return [
		j1,
		j2,
		round(clamp((145 - tcp.z) * .62, 0, 95), 1),
		round(clamp(j1 * .25 - j2 * .15, -45, 45), 1)
	];
}
function concentrationForColumn(col) {
	if (col >= 12) return 0;
	return round(100 / Math.pow(2, col - 1), 3);
}
function dispenseColorForWell(rowIndex, col) {
	return interpolateStops(clamp((col >= 12 ? .04 : 1 - (col - 1) / 11) + (rowIndex - 3.5) * .015, 0, 1), DISPENSE_GRADIENT_STOPS);
}
function scanColorForNormalizedSignal(signal) {
	return interpolateStops(clamp(signal, 0, 1), SCAN_GRADIENT_STOPS);
}
function deterministicBioNoise(rowIndex, col) {
	const hash = Math.sin((rowIndex + 1) * 12.9898 + col * 78.233) * 43758.5453;
	return .97 + (hash - Math.floor(hash)) * .06;
}
function computeAssayReading(rowIndex, col, status) {
	if (status === "skipped") return {
		od450: .08,
		fluorescenceRfu: 120,
		normalized: 0
	};
	const noise = deterministicBioNoise(rowIndex, col);
	const hill = col >= 12 ? 0 : 1 / (1 + Math.pow(col / 5.5, 3.2));
	const attenuation = status === "bubble_alert" || status === "shortfall_alert" ? .44 : 1;
	const signal = clamp(hill * noise * attenuation, 0, 1);
	return {
		od450: round(clamp(.08 + 2.37 * signal, .08, 2.45), 3),
		fluorescenceRfu: Math.round(clamp(120 + 48380 * signal, 120, 48500)),
		normalized: signal
	};
}
function createInitialWells(ts) {
	const wells = [];
	for (const row of WELL_ROWS) for (const col of WELL_COLS) wells.push({
		id: `${row}${col}`,
		row,
		col,
		volumeUl: 0,
		targetVolumeUl: TARGET_WELL_VOLUME_UL,
		reagent: "PBS Assay Buffer",
		concentrationUm: 0,
		od450: null,
		fluorescenceRfu: null,
		colorHex: "#d7f3f9",
		status: "empty",
		updatedAt: ts
	});
	return wells;
}
function createInitialArm() {
	const tcpMm = {
		x: 40,
		y: 20,
		z: 145
	};
	return {
		jointsDeg: jointsFromTcp(tcpMm),
		tcpMm,
		toolState: "home",
		targetWell: null,
		pipetteVolumeUl: 0,
		torqueNm: 1.2,
		speedMmS: 0,
		tipMounted: false,
		activeChannelCount: 0
	};
}
function createInitialTelemetry(ts) {
	return {
		ts,
		incubatorTempC: 37,
		targetTempC: 37,
		ambientTempC: 22.4,
		humidityPct: 48.5,
		co2Pct: 5,
		targetCo2Pct: 5,
		deckPressureKpa: 101.3,
		pipettePressurePa: 0,
		vibrationMmS: .11,
		armTorquePeakNm: 1.4,
		tempDriftActive: false
	};
}
function defaultConfigView(banana) {
	return {
		autoCallAgent: true,
		wakeupCooldownMs: DEFAULT_WAKEUP_COOLDOWN_MS,
		bananaModel: banana.getModel() || "gemini-nano-banana-3",
		bananaApiBaseUrl: banana.getApiBaseUrl() || "https://generativelanguage.googleapis.com/v1beta",
		bananaLiveConfigured: banana.isLiveConfigured(),
		boundSessionId: null,
		liveAgentCount: 0,
		availableSessionIds: []
	};
}
/**
* 5-stage 96-well ELISA / compound-screening wet-lab digital-twin state machine
* emitting schema-validated Real-World JSON events, 3D kinematics, telemetry waves,
* Nano Banana 3 captures, injectable anomalies, and autonomous Agent counter-controls.
*/
var LabLiveSimulator = class {
	banana;
	baseTickMs;
	getConfigView;
	runId;
	running = false;
	paused = false;
	speed = 1;
	stage = "STAGE_1_SELF_CHECK";
	stageStep = 0;
	tickCount = 0;
	eventSeq = 0;
	startedAt;
	updatedAt;
	arm;
	wells;
	wellIndex = /* @__PURE__ */ new Map();
	telemetry;
	telemetryHistory;
	alerts = [];
	captures = [];
	latestCapture = null;
	recentEvents = [];
	timer;
	disposed = false;
	eventListeners = /* @__PURE__ */ new Set();
	stateListeners = /* @__PURE__ */ new Set();
	constructor(options) {
		this.banana = options.banana;
		this.baseTickMs = options.baseTickMs ?? DEFAULT_BASE_TICK_MS;
		this.getConfigView = options.getConfigView ?? (() => defaultConfigView(this.banana));
		const now = (/* @__PURE__ */ new Date()).toISOString();
		this.runId = `run-${randomUUID().slice(0, 8)}`;
		this.startedAt = now;
		this.updatedAt = now;
		this.arm = createInitialArm();
		this.wells = createInitialWells(now);
		this.rebuildWellIndex();
		this.telemetry = createInitialTelemetry(now);
		this.telemetryHistory = [{ ...this.telemetry }];
		const initialCapture = this.banana.getPresetCapture("workstation-overview");
		this.recordCapture(initialCapture);
	}
	rebuildWellIndex() {
		this.wellIndex.clear();
		for (const well of this.wells) this.wellIndex.set(well.id, well);
	}
	onEvent(listener) {
		this.eventListeners.add(listener);
		return () => {
			this.eventListeners.delete(listener);
		};
	}
	onState(listener) {
		this.stateListeners.add(listener);
		return () => {
			this.stateListeners.delete(listener);
		};
	}
	dispose() {
		this.disposed = true;
		this.stopTimer();
		this.eventListeners.clear();
		this.stateListeners.clear();
	}
	stopTimer() {
		if (this.timer !== void 0) {
			clearInterval(this.timer);
			this.timer = void 0;
		}
	}
	scheduleTimer() {
		this.stopTimer();
		if (this.disposed || !this.running || this.paused || this.stage === "COMPLETED") return;
		const intervalMs = Math.max(80, Math.round(this.baseTickMs / this.speed));
		this.timer = setInterval(() => {
			this.step();
		}, intervalMs);
		this.timer.unref();
	}
	recordCapture(capture) {
		this.latestCapture = capture;
		this.captures.push(capture);
		if (this.captures.length > MAX_CAPTURES) this.captures.splice(0, this.captures.length - MAX_CAPTURES);
	}
	pushTelemetry(sample) {
		this.telemetry = sample;
		this.telemetryHistory.push(sample);
		if (this.telemetryHistory.length > MAX_TELEMETRY_HISTORY) this.telemetryHistory.splice(0, this.telemetryHistory.length - MAX_TELEMETRY_HISTORY);
	}
	computeStageProgress() {
		switch (this.stage) {
			case "STAGE_1_SELF_CHECK": return round(clamp(this.stageStep / 4, 0, 1), 3);
			case "STAGE_2_ASPIRATE_DISPENSE": return round(clamp(this.stageStep / 24, 0, 1), 3);
			case "STAGE_3_MIX_TRANSFER": return round(clamp(this.stageStep / 7, 0, 1), 3);
			case "STAGE_4_INCUBATION_TELEMETRY": return round(clamp(this.stageStep / 8, 0, 1), 3);
			case "STAGE_5_PLATE_SCAN": return round(clamp(this.stageStep / 9, 0, 1), 3);
			case "COMPLETED": return 1;
		}
	}
	countCompletedWells() {
		let count = 0;
		for (const well of this.wells) if (well.status === "dispensed" || well.status === "mixed" || well.status === "incubating" || well.status === "scanned") count++;
		return count;
	}
	emitEvent(input) {
		const ts = (/* @__PURE__ */ new Date()).toISOString();
		this.updatedAt = ts;
		this.eventSeq += 1;
		const event = LabRealWorldEventSchema.parse({
			schemaVersion: SCHEMA_VERSION,
			eventId: `evt-${this.runId}-${String(this.eventSeq).padStart(4, "0")}`,
			seq: this.eventSeq,
			ts,
			runId: this.runId,
			stage: this.stage,
			device: input.device,
			category: input.category,
			severity: input.severity,
			dispatchPolicy: input.dispatchPolicy,
			summary: input.summary,
			payload: input.payload,
			...input.media ? { media: input.media } : {}
		});
		this.recentEvents.push(event);
		if (this.recentEvents.length > MAX_RECENT_EVENTS) this.recentEvents.splice(0, this.recentEvents.length - MAX_RECENT_EVENTS);
		for (const listener of this.eventListeners) try {
			listener(event);
		} catch {}
		return event;
	}
	notifyState() {
		if (this.stateListeners.size === 0) return;
		const snapshot = this.getSnapshot();
		for (const listener of this.stateListeners) try {
			listener(snapshot);
		} catch {}
	}
	/** Attach an Agent dispatch receipt to a previously emitted event in the ring buffer. */
	updateEventReceipt(eventId, receipt) {
		for (let i = this.recentEvents.length - 1; i >= 0; i--) {
			const event = this.recentEvents[i];
			if (event && event.eventId === eventId) {
				this.recentEvents[i] = {
					...event,
					agentDispatch: receipt
				};
				return true;
			}
		}
		return false;
	}
	getEventById(eventId) {
		for (let i = this.recentEvents.length - 1; i >= 0; i--) {
			const event = this.recentEvents[i];
			if (event && event.eventId === eventId) return event;
		}
	}
	getAlertById(alertId) {
		return this.alerts.find((alert) => alert.alertId === alertId);
	}
	getSnapshot() {
		return structuredClone({
			runId: this.runId,
			running: this.running,
			paused: this.paused,
			speed: this.speed,
			stage: this.stage,
			stageProgress: this.computeStageProgress(),
			tickCount: this.tickCount,
			startedAt: this.startedAt,
			updatedAt: this.updatedAt,
			arm: this.arm,
			wells: this.wells,
			completedWells: this.countCompletedWells(),
			telemetry: this.telemetry,
			telemetryHistory: this.telemetryHistory,
			alerts: this.alerts,
			latestCapture: this.latestCapture,
			captures: this.captures,
			recentEvents: this.recentEvents,
			config: this.getConfigView()
		});
	}
	updateArm(patch) {
		const nextTcp = patch.tcpMm ?? this.arm.tcpMm;
		this.arm = {
			...this.arm,
			...patch,
			tcpMm: nextTcp,
			jointsDeg: jointsFromTcp(nextTcp)
		};
	}
	advanceTelemetry(overrides) {
		const ts = (/* @__PURE__ */ new Date()).toISOString();
		const phase = this.tickCount * .45;
		const targetTempC = overrides?.targetTempC ?? this.telemetry.targetTempC;
		const targetCo2Pct = overrides?.targetCo2Pct ?? this.telemetry.targetCo2Pct;
		const tempDriftActive = overrides?.tempDriftActive ?? this.telemetry.tempDriftActive;
		let nextTempC;
		if (overrides?.incubatorTempC !== void 0) nextTempC = overrides.incubatorTempC;
		else if (tempDriftActive) {
			const driftTarget = Math.max(targetTempC + 1.6, 38.6);
			nextTempC = this.telemetry.incubatorTempC + (driftTarget - this.telemetry.incubatorTempC) * .45 + Math.sin(phase) * .05;
		} else {
			const pidWave = Math.sin(phase) * .06 + Math.cos(phase * .5) * .03;
			nextTempC = this.telemetry.incubatorTempC + (targetTempC - this.telemetry.incubatorTempC) * .35 + pidWave;
		}
		const nextCo2Pct = overrides?.co2Pct ?? this.telemetry.co2Pct + (targetCo2Pct - this.telemetry.co2Pct) * .4 + Math.sin(phase * .7) * .04;
		const baseHumidity = this.stage === "STAGE_4_INCUBATION_TELEMETRY" ? 84.5 : 49;
		const nextHumidity = overrides?.humidityPct ?? this.telemetry.humidityPct + (baseHumidity - this.telemetry.humidityPct) * .3 + Math.cos(phase * .6) * .35;
		const nextSample = {
			ts,
			incubatorTempC: round(nextTempC, 2),
			targetTempC: round(targetTempC, 2),
			ambientTempC: round(22.4 + Math.sin(phase * .25) * .15, 2),
			humidityPct: round(clamp(nextHumidity, 30, 96), 1),
			co2Pct: round(clamp(nextCo2Pct, 0, 20), 2),
			targetCo2Pct: round(targetCo2Pct, 2),
			deckPressureKpa: round(101.3 + Math.sin(phase * .3) * .08, 2),
			pipettePressurePa: round(overrides?.pipettePressurePa ?? this.telemetry.pipettePressurePa * .25, 1),
			vibrationMmS: round(overrides?.vibrationMmS ?? (this.arm.speedMmS > 0 ? .28 + Math.abs(Math.sin(phase)) * .24 : .09), 2),
			armTorquePeakNm: round(overrides?.armTorquePeakNm ?? Math.max(this.arm.torqueNm, this.telemetry.armTorquePeakNm * .92), 2),
			tempDriftActive
		};
		this.pushTelemetry(nextSample);
		return nextSample;
	}
	/** Advance the wet-lab digital twin by exactly one deterministic tick. */
	step() {
		if (this.disposed || this.stage === "COMPLETED") {
			this.running = false;
			this.stopTimer();
			return null;
		}
		if (this.arm.toolState === "estop") {
			const sample = this.advanceTelemetry({
				pipettePressurePa: 0,
				vibrationMmS: .04
			});
			const event = this.emitEvent({
				device: "gantry-z-actuator",
				category: "telemetry",
				severity: "warning",
				dispatchPolicy: "stream_only",
				summary: "Gantry halted in protective E-stop hold; awaiting clear_estop recovery.",
				payload: {
					eventType: "telemetry",
					toolState: "estop",
					torqueNm: this.arm.torqueNm,
					telemetry: sample
				}
			});
			this.notifyState();
			return event;
		}
		this.tickCount += 1;
		let emitted;
		switch (this.stage) {
			case "STAGE_1_SELF_CHECK":
				emitted = this.stepStage1SelfCheck();
				break;
			case "STAGE_2_ASPIRATE_DISPENSE":
				emitted = this.stepStage2AspirateDispense();
				break;
			case "STAGE_3_MIX_TRANSFER":
				emitted = this.stepStage3MixTransfer();
				break;
			case "STAGE_4_INCUBATION_TELEMETRY":
				emitted = this.stepStage4Incubation();
				break;
			case "STAGE_5_PLATE_SCAN": emitted = this.stepStage5PlateScan();
		}
		this.notifyState();
		return emitted;
	}
	stepStage1SelfCheck() {
		const step = this.stageStep;
		this.stageStep += 1;
		if (step === 0) {
			this.updateArm({
				tcpMm: {
					x: 40,
					y: 20,
					z: 145
				},
				toolState: "home",
				targetWell: null,
				torqueNm: 1.4,
				speedMmS: 120,
				tipMounted: false,
				activeChannelCount: 0
			});
			this.advanceTelemetry({ pipettePressurePa: 0 });
			return this.emitEvent({
				device: "gantry-8ch",
				category: "motion",
				severity: "info",
				dispatchPolicy: "stream_only",
				summary: "Stage 1 self-check: homing 8-channel gantry and verifying optical encoders.",
				payload: {
					eventType: "arm_motion",
					arm: this.arm,
					check: "encoder_home"
				}
			});
		}
		if (step === 1) {
			this.updateArm({
				tcpMm: {
					x: PLATE_ORIGIN_X_MM,
					y: PLATE_ORIGIN_Y_MM,
					z: 96
				},
				toolState: "move",
				targetWell: "A1",
				torqueNm: 2.1,
				speedMmS: 185
			});
			const sample = this.advanceTelemetry({ pipettePressurePa: 18 });
			return this.emitEvent({
				device: "deck-calibrator",
				category: "telemetry",
				severity: "info",
				dispatchPolicy: "stream_only",
				summary: "Deck optical fiducials locked for 96-well SBS microplate (9.0 mm pitch).",
				payload: {
					eventType: "telemetry",
					arm: this.arm,
					telemetry: sample
				}
			});
		}
		if (step === 2) {
			const capture = this.banana.getPresetCapture("workstation-overview");
			this.recordCapture(capture);
			this.advanceTelemetry({ pipettePressurePa: 0 });
			return this.emitEvent({
				device: "banana-cam-overhead",
				category: "vision",
				severity: "info",
				dispatchPolicy: "inject",
				summary: "Optical workstation calibration snapshot verified via Nano Banana 3 camera.",
				payload: {
					eventType: "vision_capture",
					assetId: capture.assetId,
					camera: capture.camera,
					source: capture.source
				},
				media: capture
			});
		}
		this.stage = "STAGE_2_ASPIRATE_DISPENSE";
		this.stageStep = 0;
		this.advanceTelemetry({ pipettePressurePa: 0 });
		return this.emitEvent({
			device: "lab-controller",
			category: "lifecycle",
			severity: "info",
			dispatchPolicy: "inject",
			summary: "Stage 1 self-check passed; entering Stage 2 (96-well serial dilution aspirate & dispense).",
			payload: {
				eventType: "stage_transition",
				fromStage: "STAGE_1_SELF_CHECK",
				toStage: "STAGE_2_ASPIRATE_DISPENSE"
			}
		});
	}
	stepStage2AspirateDispense() {
		const step = this.stageStep;
		if (step >= 24) {
			this.stage = "STAGE_3_MIX_TRANSFER";
			this.stageStep = 0;
			return this.emitEvent({
				device: "lab-controller",
				category: "lifecycle",
				severity: "info",
				dispatchPolicy: "inject",
				summary: `Stage 2 complete (${this.countCompletedWells()}/96 wells filled); entering Stage 3 (multi-well mix & transfer).`,
				payload: {
					eventType: "stage_transition",
					fromStage: "STAGE_2_ASPIRATE_DISPENSE",
					toStage: "STAGE_3_MIX_TRANSFER",
					completedWells: this.countCompletedWells()
				}
			});
		}
		const col = Math.floor(step / 2) + 1;
		const phase = step % 2;
		this.stageStep += 1;
		if (phase === 0) {
			if (col === 1) {
				this.updateArm({
					tcpMm: {
						x: 64,
						y: 72,
						z: 42
					},
					toolState: "pick_tip",
					targetWell: null,
					pipetteVolumeUl: 0,
					torqueNm: 3.4,
					speedMmS: 140,
					tipMounted: true,
					activeChannelCount: 8
				});
				this.advanceTelemetry({ pipettePressurePa: -110 });
				return this.emitEvent({
					device: "pipettor-8ch",
					category: "motion",
					severity: "info",
					dispatchPolicy: "stream_only",
					summary: "Mounted 8 sterile 200 uL pipette tips from Rack 1 for ELISA serial dilution.",
					payload: {
						eventType: "arm_motion",
						arm: this.arm,
						column: col
					}
				});
			}
			this.updateArm({
				tcpMm: {
					x: 136,
					y: 72,
					z: 34
				},
				toolState: "aspirate",
				targetWell: null,
				pipetteVolumeUl: TARGET_WELL_VOLUME_UL,
				torqueNm: 2.6,
				speedMmS: 165,
				tipMounted: true,
				activeChannelCount: 8
			});
			const sample = this.advanceTelemetry({ pipettePressurePa: -1440 });
			return this.emitEvent({
				device: "pipettor-8ch",
				category: "motion",
				severity: "info",
				dispatchPolicy: "stream_only",
				summary: `Aspirated ${TARGET_WELL_VOLUME_UL} uL x 8 channels from reagent reservoir for column ${col}.`,
				payload: {
					eventType: "arm_motion",
					arm: this.arm,
					column: col,
					pipettePressurePa: sample.pipettePressurePa
				}
			});
		}
		const focalWellId = `C${col}`;
		const targetTcp = wellCoordsMm("C", col, 26);
		this.updateArm({
			tcpMm: targetTcp,
			toolState: "dispense",
			targetWell: focalWellId,
			pipetteVolumeUl: 0,
			torqueNm: 2.9,
			speedMmS: 115,
			tipMounted: true,
			activeChannelCount: 8
		});
		const ts = (/* @__PURE__ */ new Date()).toISOString();
		const conc = concentrationForColumn(col);
		const reagent = col === 12 ? "Blank PBS Control" : "ELISA Compound-X Dilution";
		const updatedWellIds = [];
		for (let rowIndex = 0; rowIndex < WELL_ROWS.length; rowIndex++) {
			const id = `${WELL_ROWS[rowIndex]}${col}`;
			const well = this.wellIndex.get(id);
			if (!well) continue;
			if (well.status === "bubble_alert" || well.status === "shortfall_alert" || well.status === "skipped") continue;
			well.volumeUl = TARGET_WELL_VOLUME_UL;
			well.targetVolumeUl = TARGET_WELL_VOLUME_UL;
			well.reagent = reagent;
			well.concentrationUm = conc;
			well.colorHex = dispenseColorForWell(rowIndex, col);
			well.status = "dispensed";
			well.updatedAt = ts;
			updatedWellIds.push(id);
		}
		const sample = this.advanceTelemetry({ pipettePressurePa: 1190 });
		let midStageCapture;
		if (col === 6) {
			midStageCapture = this.banana.getPresetCapture("plate-dispensing", { focusWell: "C6" });
			this.recordCapture(midStageCapture);
		}
		const liquidEvent = this.emitEvent({
			device: "pipettor-8ch",
			category: "liquid",
			severity: "info",
			dispatchPolicy: "stream_only",
			summary: `Dispensed ${TARGET_WELL_VOLUME_UL} uL (${conc} uM) into column ${col} (A${col}-H${col}); ${this.countCompletedWells()}/96 wells filled.`,
			payload: {
				eventType: "plate_well",
				column: col,
				wellIds: updatedWellIds,
				volumeUl: TARGET_WELL_VOLUME_UL,
				concentrationUm: conc,
				reagent,
				arm: this.arm
			}
		});
		if (midStageCapture) this.emitEvent({
			device: "banana-cam-overhead",
			category: "vision",
			severity: "info",
			dispatchPolicy: "inject",
			summary: "Mid-dispensing 96-well meniscus gradient inspection captured via Nano Banana 3.",
			payload: {
				eventType: "vision_capture",
				assetId: midStageCapture.assetId,
				column: col,
				completedWells: this.countCompletedWells()
			},
			media: midStageCapture
		});
		else if (col % 4 === 0) this.emitEvent({
			device: "deck-telemetry",
			category: "telemetry",
			severity: "info",
			dispatchPolicy: "stream_only",
			summary: `Deck telemetry nominal: incubator ${sample.incubatorTempC}°C, CO2 ${sample.co2Pct}%, pipette ${sample.pipettePressurePa} Pa.`,
			payload: {
				eventType: "telemetry",
				telemetry: sample
			}
		});
		return liquidEvent;
	}
	stepStage3MixTransfer() {
		const step = this.stageStep;
		this.stageStep += 1;
		if (step < 6) {
			const startCol = step * 2 + 1;
			const endCol = startCol + 1;
			const pressureWave = Math.round(Math.sin((step + 1) * 1.45) * 1480);
			const tcp = wellCoordsMm("D", startCol, 28);
			this.updateArm({
				tcpMm: tcp,
				toolState: "mix",
				targetWell: `D${startCol}`,
				pipetteVolumeUl: 60,
				torqueNm: 3.1,
				speedMmS: 95,
				tipMounted: true,
				activeChannelCount: 8
			});
			const ts = (/* @__PURE__ */ new Date()).toISOString();
			const mixedWellIds = [];
			for (let col = startCol; col <= endCol; col++) for (const row of WELL_ROWS) {
				const well = this.wellIndex.get(`${row}${col}`);
				if (!well) continue;
				if (well.status === "dispensed" || well.status === "empty") {
					if (well.volumeUl === 0) {
						well.volumeUl = TARGET_WELL_VOLUME_UL;
						well.concentrationUm = concentrationForColumn(col);
						well.colorHex = dispenseColorForWell(WELL_ROWS.indexOf(row), col);
					}
					well.status = "mixed";
					well.updatedAt = ts;
					mixedWellIds.push(well.id);
				}
			}
			const sample = this.advanceTelemetry({
				pipettePressurePa: pressureWave,
				vibrationMmS: .34
			});
			return this.emitEvent({
				device: "pipettor-8ch",
				category: "liquid",
				severity: "info",
				dispatchPolicy: "stream_only",
				summary: `Mixed columns ${startCol}-${endCol} (3 aspiration strokes, pipette pressure ${sample.pipettePressurePa} Pa).`,
				payload: {
					eventType: "plate_well",
					columns: [startCol, endCol],
					wellIds: mixedWellIds,
					pipettePressurePa: sample.pipettePressurePa,
					arm: this.arm
				}
			});
		}
		this.updateArm({
			tcpMm: {
				x: 92,
				y: 118,
				z: 68
			},
			toolState: "eject_tip",
			targetWell: null,
			pipetteVolumeUl: 0,
			torqueNm: 2.2,
			speedMmS: 130,
			tipMounted: false,
			activeChannelCount: 0
		});
		this.stage = "STAGE_4_INCUBATION_TELEMETRY";
		this.stageStep = 0;
		this.advanceTelemetry({ pipettePressurePa: 0 });
		return this.emitEvent({
			device: "lab-controller",
			category: "lifecycle",
			severity: "info",
			dispatchPolicy: "inject",
			summary: "Stage 3 mixing complete & tips ejected; transferring plate to Stage 4 CO2 thermal incubation.",
			payload: {
				eventType: "stage_transition",
				fromStage: "STAGE_3_MIX_TRANSFER",
				toStage: "STAGE_4_INCUBATION_TELEMETRY",
				arm: this.arm
			}
		});
	}
	stepStage4Incubation() {
		const step = this.stageStep;
		this.stageStep += 1;
		if (step === 0) {
			this.updateArm({
				tcpMm: {
					x: 340,
					y: 70,
					z: 85
				},
				toolState: "idle",
				targetWell: null,
				pipetteVolumeUl: 0,
				torqueNm: 1.3,
				speedMmS: 0,
				tipMounted: false,
				activeChannelCount: 0
			});
			const ts = (/* @__PURE__ */ new Date()).toISOString();
			for (const well of this.wells) if (well.status === "dispensed" || well.status === "mixed") {
				well.status = "incubating";
				well.updatedAt = ts;
			}
			const capture = this.banana.getPresetCapture("incubator-telemetry-view");
			this.recordCapture(capture);
			const sample = this.advanceTelemetry({
				pipettePressurePa: 0,
				humidityPct: 83.4
			});
			return this.emitEvent({
				device: "co2-incubator",
				category: "vision",
				severity: "info",
				dispatchPolicy: "inject",
				summary: `Plate seated in CO2 incubator (${sample.incubatorTempC}°C / ${sample.co2Pct}% CO2); Nano Banana 3 chamber view acquired.`,
				payload: {
					eventType: "vision_capture",
					assetId: capture.assetId,
					telemetry: sample
				},
				media: capture
			});
		}
		const sample = this.advanceTelemetry({ pipettePressurePa: 0 });
		if (step < 7) {
			const overThreshold = sample.incubatorTempC > INCUBATOR_TEMP_THRESHOLD_C;
			return this.emitEvent({
				device: "co2-incubator",
				category: "telemetry",
				severity: overThreshold ? "warning" : "info",
				dispatchPolicy: "stream_only",
				summary: `Incubation PID telemetry (${step}/6): ${sample.incubatorTempC}°C (target ${sample.targetTempC}°C), CO2 ${sample.co2Pct}%, RH ${sample.humidityPct}%.`,
				payload: {
					eventType: "telemetry",
					cycle: step,
					telemetry: sample
				}
			});
		}
		this.stage = "STAGE_5_PLATE_SCAN";
		this.stageStep = 0;
		return this.emitEvent({
			device: "lab-controller",
			category: "lifecycle",
			severity: "info",
			dispatchPolicy: "inject",
			summary: "Stage 4 thermal incubation complete; transferring plate to Stage 5 optical ELISA & fluorescence scan.",
			payload: {
				eventType: "stage_transition",
				fromStage: "STAGE_4_INCUBATION_TELEMETRY",
				toStage: "STAGE_5_PLATE_SCAN",
				telemetry: sample
			}
		});
	}
	stepStage5PlateScan() {
		const step = this.stageStep;
		this.stageStep += 1;
		if (step < WELL_ROWS.length) {
			const row = WELL_ROWS[step];
			const tcp = wellCoordsMm(row, 6, 52);
			this.updateArm({
				tcpMm: tcp,
				toolState: "scan",
				targetWell: `${row}6`,
				pipetteVolumeUl: 0,
				torqueNm: 1.5,
				speedMmS: 150
			});
			const ts = (/* @__PURE__ */ new Date()).toISOString();
			let minOd = Number.POSITIVE_INFINITY;
			let maxOd = 0;
			let maxRfu = 0;
			const readings = [];
			for (const col of WELL_COLS) {
				const well = this.wellIndex.get(`${row}${col}`);
				if (!well) continue;
				const reading = computeAssayReading(step, col, well.status);
				well.od450 = reading.od450;
				well.fluorescenceRfu = reading.fluorescenceRfu;
				if (well.status !== "bubble_alert" && well.status !== "shortfall_alert" && well.status !== "skipped") {
					well.status = "scanned";
					well.colorHex = scanColorForNormalizedSignal(reading.normalized);
				}
				well.updatedAt = ts;
				minOd = Math.min(minOd, reading.od450);
				maxOd = Math.max(maxOd, reading.od450);
				maxRfu = Math.max(maxRfu, reading.fluorescenceRfu);
				readings.push({
					well: well.id,
					od450: reading.od450,
					fluorescenceRfu: reading.fluorescenceRfu
				});
			}
			this.advanceTelemetry({
				pipettePressurePa: 0,
				vibrationMmS: .16
			});
			return this.emitEvent({
				device: "plate-reader-optics",
				category: "scan",
				severity: "info",
				dispatchPolicy: "stream_only",
				summary: `Scanned row ${row} (12 wells): OD450 ${round(minOd, 3)}-${round(maxOd, 3)}, peak fluorescence ${maxRfu} RFU.`,
				payload: {
					eventType: "plate_scan",
					row,
					minOd450: round(minOd, 3),
					maxOd450: round(maxOd, 3),
					peakFluorescenceRfu: maxRfu,
					readings
				}
			});
		}
		const capture = this.banana.getPresetCapture("plate-fluorescence-scan");
		this.recordCapture(capture);
		this.updateArm({
			tcpMm: {
				x: 40,
				y: 20,
				z: 145
			},
			toolState: "home",
			targetWell: null,
			pipetteVolumeUl: 0,
			torqueNm: 1.2,
			speedMmS: 0,
			tipMounted: false,
			activeChannelCount: 0
		});
		this.stage = "COMPLETED";
		this.running = false;
		this.paused = false;
		this.stopTimer();
		const scanned = this.wells.filter((w) => w.od450 !== null);
		const meanOd450 = scanned.length > 0 ? round(scanned.reduce((sum, w) => sum + (w.od450 ?? 0), 0) / scanned.length, 3) : 0;
		const maxFluorescenceRfu = scanned.reduce((max, w) => Math.max(max, w.fluorescenceRfu ?? 0), 0);
		const activeAlerts = this.alerts.filter((a) => a.active).length;
		this.emitEvent({
			device: "plate-reader-optics",
			category: "vision",
			severity: "info",
			dispatchPolicy: "inject",
			summary: "96-well ELISA & fluorescence optical scan image captured via Nano Banana 3.",
			payload: {
				eventType: "vision_capture",
				assetId: capture.assetId,
				camera: capture.camera
			},
			media: capture
		});
		return this.emitEvent({
			device: "lab-controller",
			category: "lifecycle",
			severity: "info",
			dispatchPolicy: "wakeup",
			summary: `Assay run ${this.runId} COMPLETED: ${this.countCompletedWells()}/96 wells assayed, mean OD450 ${meanOd450}, peak ${maxFluorescenceRfu} RFU (${activeAlerts} active alerts).`,
			payload: {
				eventType: "run_completed",
				runId: this.runId,
				completedWells: this.countCompletedWells(),
				meanOd450,
				maxFluorescenceRfu,
				ec50ColumnEstimate: 5.5,
				activeAlertCount: activeAlerts,
				telemetry: this.telemetry
			},
			media: capture
		});
	}
	upsertActiveAlert(alert) {
		const now = (/* @__PURE__ */ new Date()).toISOString();
		for (const existing of this.alerts) if (existing.active && existing.code === alert.code && existing.well === alert.well) {
			existing.active = false;
			existing.resolvedAt = now;
		}
		const created = {
			...alert,
			alertId: `alrt-${randomUUID().slice(0, 8)}`,
			active: true,
			createdAt: now,
			resolvedAt: null
		};
		this.alerts.unshift(created);
		if (this.alerts.length > 40) this.alerts.length = 40;
		return created;
	}
	/** Inject one of the 3 realistic physical wet-lab anomalies (`bubble`, `temp_drift`, `arm_torque`). */
	injectAnomaly(kind, requestedWell) {
		const now = (/* @__PURE__ */ new Date()).toISOString();
		if (kind === "bubble") {
			const targetWellId = normalizeWellId(requestedWell) ?? "C4";
			const well = this.wellIndex.get(targetWellId) ?? this.wellIndex.get("C4");
			well.status = "bubble_alert";
			well.volumeUl = 42.3;
			well.targetVolumeUl = TARGET_WELL_VOLUME_UL;
			well.concentrationUm = concentrationForColumn(well.col);
			well.reagent = well.col === 12 ? "Blank PBS Control" : "ELISA Compound-X Dilution";
			well.colorHex = "#f97316";
			well.updatedAt = now;
			const tcp = wellCoordsMm(well.row, well.col, 32);
			this.updateArm({
				tcpMm: tcp,
				toolState: "dispense",
				targetWell: well.id,
				pipetteVolumeUl: 57.7,
				torqueNm: 3.2,
				speedMmS: 0,
				tipMounted: true,
				activeChannelCount: 8
			});
			const sample = this.advanceTelemetry({
				pipettePressurePa: -385,
				vibrationMmS: .42
			});
			const capture = this.banana.getPresetCapture("well-bubble-anomaly", {
				camera: "well_closeup",
				focusWell: well.id,
				caption: `Well ${well.id} high-magnification QC capture: trapped air bubble & meniscus shortfall (42.3 / 100 uL)`
			});
			this.recordCapture(capture);
			const alert = this.upsertActiveAlert({
				code: "LIQUID_SHORTFALL_BUBBLE",
				kind: "bubble",
				severity: "critical",
				device: "pipettor-8ch",
				well: well.id,
				title: `Well ${well.id} Bubble & Volume Shortfall`,
				message: `Optical meniscus QC detected a trapped air bubble in well ${well.id} (${well.volumeUl} uL vs ${TARGET_WELL_VOLUME_UL} uL target; pipette pressure ${sample.pipettePressurePa} Pa).`,
				recommendedTool: "lab_live_command_arm",
				recommendedArgs: {
					command: "reaspirate_well",
					well: well.id,
					volumeUl: TARGET_WELL_VOLUME_UL
				}
			});
			const event = this.emitEvent({
				device: "pipettor-8ch",
				category: "alert",
				severity: "critical",
				dispatchPolicy: "wakeup",
				summary: `CRITICAL [LIQUID_SHORTFALL_BUBBLE] Well ${well.id}: trapped air bubble & liquid shortfall (${well.volumeUl} uL / ${TARGET_WELL_VOLUME_UL} uL).`,
				payload: {
					eventType: "anomaly_alert",
					alertId: alert.alertId,
					code: alert.code,
					kind: alert.kind,
					well: well.id,
					measuredVolumeUl: well.volumeUl,
					targetVolumeUl: TARGET_WELL_VOLUME_UL,
					pipettePressurePa: sample.pipettePressurePa,
					recommendedTool: alert.recommendedTool,
					recommendedArgs: alert.recommendedArgs
				},
				media: capture
			});
			this.notifyState();
			return {
				alert,
				event
			};
		}
		if (kind === "temp_drift") {
			const sample = this.advanceTelemetry({
				incubatorTempC: 38.6,
				tempDriftActive: true,
				humidityPct: 76.2
			});
			const capture = this.banana.getPresetCapture("incubator-telemetry-view", {
				camera: "incubator",
				focusWell: null,
				caption: `CO2 incubator thermal drift alert: ${sample.incubatorTempC}°C (threshold 37.8°C, target ${sample.targetTempC}°C)`
			});
			this.recordCapture(capture);
			const alert = this.upsertActiveAlert({
				code: "INCUBATOR_TEMP_DRIFT",
				kind: "temp_drift",
				severity: "critical",
				device: "co2-incubator",
				well: null,
				title: `Incubator Thermal Drift (${sample.incubatorTempC}°C)`,
				message: `CO2 incubator chamber temperature drifted to ${sample.incubatorTempC}°C, exceeding the ${INCUBATOR_TEMP_THRESHOLD_C}°C ELISA stability ceiling.`,
				recommendedTool: "lab_live_adjust_telemetry",
				recommendedArgs: {
					targetTempC: 37,
					resetDrift: true
				}
			});
			const event = this.emitEvent({
				device: "co2-incubator",
				category: "alert",
				severity: "critical",
				dispatchPolicy: "wakeup",
				summary: `CRITICAL [INCUBATOR_TEMP_DRIFT] Chamber drifted to ${sample.incubatorTempC}°C (> ${INCUBATOR_TEMP_THRESHOLD_C}°C ceiling).`,
				payload: {
					eventType: "anomaly_alert",
					alertId: alert.alertId,
					code: alert.code,
					kind: alert.kind,
					incubatorTempC: sample.incubatorTempC,
					targetTempC: sample.targetTempC,
					thresholdTempC: INCUBATOR_TEMP_THRESHOLD_C,
					telemetry: sample,
					recommendedTool: alert.recommendedTool,
					recommendedArgs: alert.recommendedArgs
				},
				media: capture
			});
			this.notifyState();
			return {
				alert,
				event
			};
		}
		const torqueNm = 19.4;
		this.paused = true;
		this.stopTimer();
		this.updateArm({
			toolState: "estop",
			torqueNm,
			speedMmS: 0
		});
		const sample = this.advanceTelemetry({
			armTorquePeakNm: torqueNm,
			vibrationMmS: 1.85,
			pipettePressurePa: 0
		});
		const capture = this.banana.getPresetCapture("arm-torque-hold", {
			camera: "arm_closeup",
			focusWell: this.arm.targetWell,
			caption: `Gantry Z-axis actuator halted in E-stop safety hold (torque spike ${torqueNm} N·m)`
		});
		this.recordCapture(capture);
		const alert = this.upsertActiveAlert({
			code: "ARM_TORQUE_COLLISION",
			kind: "arm_torque",
			severity: "critical",
			device: "gantry-z-actuator",
			well: this.arm.targetWell,
			title: `Gantry Z-Axis Torque E-Stop (${torqueNm} N·m)`,
			message: `Protective collision stop triggered at ${torqueNm} N·m on the Z-axis actuator; motion paused pending inspection and E-stop clearance.`,
			recommendedTool: "lab_live_command_arm",
			recommendedArgs: { command: "clear_estop" }
		});
		const event = this.emitEvent({
			device: "gantry-z-actuator",
			category: "alert",
			severity: "critical",
			dispatchPolicy: "wakeup",
			summary: `CRITICAL [ARM_TORQUE_COLLISION] Z-axis torque spiked to ${torqueNm} N·m; gantry entered protective E-stop hold.`,
			payload: {
				eventType: "anomaly_alert",
				alertId: alert.alertId,
				code: alert.code,
				kind: alert.kind,
				torqueNm,
				toolState: "estop",
				arm: this.arm,
				telemetry: sample,
				recommendedTool: alert.recommendedTool,
				recommendedArgs: alert.recommendedArgs
			},
			media: capture
		});
		this.notifyState();
		return {
			alert,
			event
		};
	}
	/** Execute an arm command (used by both DSH Agent tools and operator controls). */
	commandArm(params) {
		const now = (/* @__PURE__ */ new Date()).toISOString();
		const actor = params.actor ?? "agent";
		const resolvedAlertIds = [];
		let targetWellId = normalizeWellId(params.well);
		let summary;
		if (params.command === "home" || params.command === "clear_estop") {
			const wasEstop = this.arm.toolState === "estop";
			this.updateArm({
				tcpMm: {
					x: 40,
					y: 20,
					z: 145
				},
				toolState: "home",
				targetWell: null,
				torqueNm: 1.3,
				speedMmS: 110
			});
			this.advanceTelemetry({
				armTorquePeakNm: 2.1,
				vibrationMmS: .14,
				pipettePressurePa: 0
			});
			for (const alert of this.alerts) if (alert.active && alert.code === "ARM_TORQUE_COLLISION") {
				alert.active = false;
				alert.resolvedAt = now;
				resolvedAlertIds.push(alert.alertId);
			}
			if (params.command === "clear_estop" || wasEstop) {
				if (this.running && this.paused) {
					this.paused = false;
					this.scheduleTimer();
				}
			}
			summary = params.command === "clear_estop" ? `Cleared protective E-stop, homed gantry (torque nominal 1.3 N·m), resolved ${resolvedAlertIds.length} alert(s).` : `Homed 8-channel robotic gantry to (40, 20, 145) mm.`;
			const actionEvent = this.emitEvent({
				device: "gantry-8ch",
				category: actor === "agent" ? "agent" : "recovery",
				severity: "info",
				dispatchPolicy: "stream_only",
				summary,
				payload: {
					eventType: "agent_action",
					actor,
					command: params.command,
					reason: params.reason ?? null,
					resolvedAlertIds,
					arm: this.arm
				}
			});
			this.emitEvent({
				device: "gantry-8ch",
				category: "motion",
				severity: "info",
				dispatchPolicy: "stream_only",
				summary: `Arm motion verified at home pose (${this.arm.toolState}, ${this.arm.torqueNm} N·m).`,
				payload: {
					eventType: "arm_motion",
					arm: this.arm
				}
			});
			this.notifyState();
			return {
				ok: true,
				command: params.command,
				well: null,
				armToolState: this.arm.toolState,
				torqueNm: this.arm.torqueNm,
				resolvedAlertIds,
				paused: this.paused,
				running: this.running,
				summary,
				event: actionEvent
			};
		}
		if (!targetWellId) targetWellId = this.alerts.find((a) => a.active && a.code === "LIQUID_SHORTFALL_BUBBLE" && a.well)?.well ?? "C4";
		const well = this.wellIndex.get(targetWellId) ?? this.wellIndex.get("C4");
		targetWellId = well.id;
		const tcp = wellCoordsMm(well.row, well.col, 26);
		const targetVolume = clamp(params.volumeUl ?? TARGET_WELL_VOLUME_UL, 10, 1e3);
		if (params.command === "skip_well") {
			well.status = "skipped";
			well.volumeUl = 0;
			well.colorHex = "#94a3b8";
			well.updatedAt = now;
			this.updateArm({
				tcpMm: {
					...tcp,
					z: 92
				},
				toolState: "move",
				targetWell: well.id,
				torqueNm: 1.8,
				speedMmS: 140
			});
			summary = `Marked well ${well.id} as skipped per ${actor} command.`;
		} else {
			const recoveredStatus = this.stage === "STAGE_4_INCUBATION_TELEMETRY" ? "incubating" : this.stage === "STAGE_3_MIX_TRANSFER" ? "mixed" : this.stage === "STAGE_5_PLATE_SCAN" || this.stage === "COMPLETED" ? "scanned" : "dispensed";
			well.volumeUl = round(targetVolume, 1);
			well.targetVolumeUl = TARGET_WELL_VOLUME_UL;
			well.concentrationUm = concentrationForColumn(well.col);
			well.reagent = well.col === 12 ? "Blank PBS Control" : "ELISA Compound-X Dilution";
			well.status = recoveredStatus;
			well.colorHex = dispenseColorForWell(WELL_ROWS.indexOf(well.row), well.col);
			if (recoveredStatus === "scanned") {
				const reading = computeAssayReading(WELL_ROWS.indexOf(well.row), well.col, "scanned");
				well.od450 = reading.od450;
				well.fluorescenceRfu = reading.fluorescenceRfu;
				well.colorHex = scanColorForNormalizedSignal(reading.normalized);
			}
			well.updatedAt = now;
			this.updateArm({
				tcpMm: tcp,
				toolState: "dispense",
				targetWell: well.id,
				pipetteVolumeUl: 0,
				torqueNm: 2.5,
				speedMmS: 105,
				tipMounted: true,
				activeChannelCount: 1
			});
			this.advanceTelemetry({
				pipettePressurePa: 1120,
				vibrationMmS: .22
			});
			summary = `${params.command === "reaspirate_well" ? "Re-aspirated & re-dispensed" : "Retried dispense on"} well ${well.id} to ${well.volumeUl} uL${params.replaceTip ? " with fresh sterile tip" : ""}.`;
		}
		for (const alert of this.alerts) if (alert.active && alert.code === "LIQUID_SHORTFALL_BUBBLE" && (alert.well === well.id || alert.well === null)) {
			alert.active = false;
			alert.resolvedAt = now;
			resolvedAlertIds.push(alert.alertId);
		}
		const actionEvent = this.emitEvent({
			device: "pipettor-8ch",
			category: actor === "agent" ? "agent" : "recovery",
			severity: "info",
			dispatchPolicy: "stream_only",
			summary,
			payload: {
				eventType: "agent_action",
				actor,
				command: params.command,
				well: well.id,
				volumeUl: well.volumeUl,
				replaceTip: params.replaceTip ?? false,
				reason: params.reason ?? null,
				resolvedAlertIds,
				arm: this.arm
			}
		});
		this.emitEvent({
			device: "pipettor-8ch",
			category: "liquid",
			severity: "info",
			dispatchPolicy: "stream_only",
			summary: `Well ${well.id} updated: status=${well.status}, volume=${well.volumeUl} uL.`,
			payload: {
				eventType: "plate_well",
				well
			}
		});
		this.notifyState();
		return {
			ok: true,
			command: params.command,
			well: well.id,
			armToolState: this.arm.toolState,
			torqueNm: this.arm.torqueNm,
			resolvedAlertIds,
			paused: this.paused,
			running: this.running,
			summary,
			event: actionEvent
		};
	}
	/** Stabilize / adjust incubator environmental telemetry setpoints and clear thermal drift. */
	adjustTelemetry(params) {
		const now = (/* @__PURE__ */ new Date()).toISOString();
		const actor = params.actor ?? "agent";
		const nextTargetTempC = params.targetTempC !== void 0 ? round(clamp(params.targetTempC, 4, 60), 2) : this.telemetry.targetTempC;
		const nextTargetCo2Pct = params.co2Pct !== void 0 ? round(clamp(params.co2Pct, 0, 20), 2) : this.telemetry.targetCo2Pct;
		const shouldResetDrift = params.resetDrift ?? true;
		const pulledTempC = shouldResetDrift ? round(nextTargetTempC + (this.telemetry.incubatorTempC > nextTargetTempC ? .14 : -.06), 2) : this.telemetry.incubatorTempC;
		const sample = this.advanceTelemetry({
			targetTempC: nextTargetTempC,
			targetCo2Pct: nextTargetCo2Pct,
			incubatorTempC: pulledTempC,
			co2Pct: round(nextTargetCo2Pct + .02, 2),
			tempDriftActive: shouldResetDrift ? false : this.telemetry.tempDriftActive
		});
		const resolvedAlertIds = [];
		if (shouldResetDrift) {
			for (const alert of this.alerts) if (alert.active && alert.code === "INCUBATOR_TEMP_DRIFT") {
				alert.active = false;
				alert.resolvedAt = now;
				resolvedAlertIds.push(alert.alertId);
			}
		}
		const summary = `Stabilized CO2 incubator PID setpoint to ${sample.targetTempC}°C / ${sample.targetCo2Pct}% CO2 (chamber now ${sample.incubatorTempC}°C, drift cleared=${shouldResetDrift}).`;
		const actionEvent = this.emitEvent({
			device: "co2-incubator",
			category: actor === "agent" ? "agent" : "recovery",
			severity: "info",
			dispatchPolicy: "stream_only",
			summary,
			payload: {
				eventType: "agent_action",
				actor,
				targetTempC: sample.targetTempC,
				co2Pct: sample.targetCo2Pct,
				resetDrift: shouldResetDrift,
				reason: params.reason ?? null,
				resolvedAlertIds,
				telemetry: sample
			}
		});
		this.emitEvent({
			device: "co2-incubator",
			category: "telemetry",
			severity: "info",
			dispatchPolicy: "stream_only",
			summary: `Incubator telemetry recovered: ${sample.incubatorTempC}°C / ${sample.co2Pct}% CO2.`,
			payload: {
				eventType: "telemetry",
				telemetry: sample
			}
		});
		this.notifyState();
		return {
			ok: true,
			incubatorTempC: sample.incubatorTempC,
			targetTempC: sample.targetTempC,
			co2Pct: sample.co2Pct,
			targetCo2Pct: sample.targetCo2Pct,
			tempDriftActive: sample.tempDriftActive,
			resolvedAlertIds,
			summary,
			event: actionEvent
		};
	}
	/** Trigger a Nano Banana 3 camera capture (live API if configured, preset fallback otherwise). */
	async triggerCapture(params) {
		const focusWell = params.focusWell !== void 0 ? normalizeWellId(params.focusWell) : this.arm.targetWell;
		const capture = await this.banana.capture({
			camera: params.camera,
			focusWell,
			prompt: params.prompt,
			promptHint: params.promptHint,
			caption: params.caption,
			aspectRatio: params.aspectRatio,
			forcePresetFallback: params.forcePresetFallback,
			stage: this.stage
		});
		this.recordCapture(capture);
		const event = this.emitEvent({
			device: `banana-cam-${params.camera}`,
			category: "vision",
			severity: "info",
			dispatchPolicy: params.notifyAgent ? "wakeup" : "inject",
			summary: `Nano Banana 3 capture (${capture.source}, ${capture.camera}${capture.focusWell ? `, well ${capture.focusWell}` : ""}): ${capture.caption}`,
			payload: {
				eventType: "vision_capture",
				actor: params.actor ?? "operator",
				assetId: capture.assetId,
				camera: capture.camera,
				focusWell: capture.focusWell,
				source: capture.source,
				model: capture.model
			},
			media: capture
		});
		this.notifyState();
		return {
			capture,
			event
		};
	}
	/** Execute high-level run lifecycle & operator controls (supports all `LabControlRequest` actions + `step`). */
	controlRun(request) {
		switch (request.action) {
			case "start": {
				if (this.stage === "COMPLETED") this.resetState(false);
				this.running = true;
				this.paused = false;
				this.scheduleTimer();
				const event = this.emitEvent({
					device: "lab-controller",
					category: "lifecycle",
					severity: "info",
					dispatchPolicy: "stream_only",
					summary: `Started wet-lab run ${this.runId} at ${this.speed}x speed (${this.stage}).`,
					payload: {
						eventType: "run_control",
						action: "start",
						speed: this.speed,
						stage: this.stage
					}
				});
				this.notifyState();
				return {
					ok: true,
					action: "start",
					summary: event.summary,
					event,
					snapshot: this.getSnapshot()
				};
			}
			case "pause": {
				this.paused = true;
				this.stopTimer();
				const event = this.emitEvent({
					device: "lab-controller",
					category: "control",
					severity: "info",
					dispatchPolicy: "stream_only",
					summary: `Paused wet-lab run ${this.runId} at ${this.stage}.`,
					payload: {
						eventType: "run_control",
						action: "pause",
						stage: this.stage
					}
				});
				this.notifyState();
				return {
					ok: true,
					action: "pause",
					summary: event.summary,
					event,
					snapshot: this.getSnapshot()
				};
			}
			case "resume": {
				if (this.stage === "COMPLETED") this.resetState(false);
				this.running = true;
				this.paused = false;
				if (this.arm.toolState !== "estop") this.scheduleTimer();
				const event = this.emitEvent({
					device: "lab-controller",
					category: "control",
					severity: "info",
					dispatchPolicy: "stream_only",
					summary: `Resumed wet-lab run ${this.runId} (${this.stage}).`,
					payload: {
						eventType: "run_control",
						action: "resume",
						stage: this.stage
					}
				});
				this.notifyState();
				return {
					ok: true,
					action: "resume",
					summary: event.summary,
					event,
					snapshot: this.getSnapshot()
				};
			}
			case "step": {
				const event = this.step();
				return {
					ok: true,
					action: "step",
					summary: event?.summary ?? `Run ${this.runId} already at ${this.stage}.`,
					event,
					snapshot: this.getSnapshot()
				};
			}
			case "reset": {
				this.resetState(false);
				const event = this.emitEvent({
					device: "lab-controller",
					category: "lifecycle",
					severity: "info",
					dispatchPolicy: "stream_only",
					summary: `Reset workstation to clean 96-well plate (${this.runId}, STAGE_1_SELF_CHECK).`,
					payload: {
						eventType: "run_control",
						action: "reset",
						runId: this.runId
					}
				});
				this.notifyState();
				return {
					ok: true,
					action: "reset",
					summary: event.summary,
					event,
					snapshot: this.getSnapshot()
				};
			}
			case "set_speed": {
				this.speed = round(clamp(request.speed, .25, 8), 2);
				if (this.running && !this.paused) this.scheduleTimer();
				const event = this.emitEvent({
					device: "lab-controller",
					category: "control",
					severity: "info",
					dispatchPolicy: "stream_only",
					summary: `Updated simulation speed to ${this.speed}x.`,
					payload: {
						eventType: "run_control",
						action: "set_speed",
						speed: this.speed
					}
				});
				this.notifyState();
				return {
					ok: true,
					action: "set_speed",
					summary: event.summary,
					event,
					snapshot: this.getSnapshot()
				};
			}
			case "jump_stage": {
				this.applyStageJump(request.stage);
				const event = this.emitEvent({
					device: "lab-controller",
					category: "control",
					severity: "info",
					dispatchPolicy: "inject",
					summary: `Jumped workstation directly to ${request.stage}.`,
					payload: {
						eventType: "stage_jump",
						stage: request.stage
					}
				});
				this.notifyState();
				return {
					ok: true,
					action: "jump_stage",
					summary: event.summary,
					event,
					snapshot: this.getSnapshot()
				};
			}
			case "inject_anomaly": {
				const { event } = this.injectAnomaly(request.kind, request.well);
				return {
					ok: true,
					action: "inject_anomaly",
					summary: event.summary,
					event,
					snapshot: this.getSnapshot()
				};
			}
			case "resolve_alert": {
				const now = (/* @__PURE__ */ new Date()).toISOString();
				const resolved = [];
				for (const alert of this.alerts) {
					if (!alert.active) continue;
					const matchesId = request.alertId ? alert.alertId === request.alertId : true;
					const matchesKind = request.kind ? alert.kind === request.kind : true;
					if (matchesId && matchesKind) {
						alert.active = false;
						alert.resolvedAt = now;
						resolved.push(alert.alertId);
						if (alert.code === "INCUBATOR_TEMP_DRIFT") this.advanceTelemetry({
							incubatorTempC: this.telemetry.targetTempC,
							tempDriftActive: false
						});
						else if (alert.code === "ARM_TORQUE_COLLISION" && this.arm.toolState === "estop") {
							this.updateArm({
								toolState: "home",
								torqueNm: 1.3
							});
							if (this.running && this.paused) {
								this.paused = false;
								this.scheduleTimer();
							}
						}
					}
				}
				const event = this.emitEvent({
					device: "lab-controller",
					category: "recovery",
					severity: "info",
					dispatchPolicy: "stream_only",
					summary: `Resolved ${resolved.length} active alert(s)${request.note ? `: ${request.note}` : "."}`,
					payload: {
						eventType: "resolve_alert",
						resolvedAlertIds: resolved,
						note: request.note ?? null
					}
				});
				this.notifyState();
				return {
					ok: true,
					action: "resolve_alert",
					summary: event.summary,
					event,
					snapshot: this.getSnapshot()
				};
			}
			case "reaspirate_well": {
				const res = this.commandArm({
					command: "reaspirate_well",
					well: request.well,
					volumeUl: request.volumeUl,
					replaceTip: request.replaceTip,
					actor: "operator"
				});
				return {
					ok: res.ok,
					action: "reaspirate_well",
					summary: res.summary,
					event: res.event,
					snapshot: this.getSnapshot()
				};
			}
			case "stabilize_incubator": {
				const res = this.adjustTelemetry({
					targetTempC: request.targetTempC,
					co2Pct: request.targetCo2Pct,
					resetDrift: true,
					actor: "operator"
				});
				return {
					ok: res.ok,
					action: "stabilize_incubator",
					summary: res.summary,
					event: res.event,
					snapshot: this.getSnapshot()
				};
			}
			case "home_arm": {
				const res = this.commandArm({
					command: request.clearEstop ? "clear_estop" : "home",
					actor: "operator"
				});
				return {
					ok: res.ok,
					action: "home_arm",
					summary: res.summary,
					event: res.event,
					snapshot: this.getSnapshot()
				};
			}
			case "estop": {
				this.paused = true;
				this.stopTimer();
				this.updateArm({
					toolState: "estop",
					speedMmS: 0
				});
				const event = this.emitEvent({
					device: "gantry-z-actuator",
					category: "alert",
					severity: "critical",
					dispatchPolicy: "wakeup",
					summary: `Emergency stop engaged${request.reason ? `: ${request.reason}` : "."}`,
					payload: {
						eventType: "manual_estop",
						reason: request.reason ?? null,
						arm: this.arm
					}
				});
				this.notifyState();
				return {
					ok: true,
					action: "estop",
					summary: event.summary,
					event,
					snapshot: this.getSnapshot()
				};
			}
			case "focus_camera": {
				const well = normalizeWellId(request.well);
				const capture = this.banana.getPresetCapture(request.camera, {
					camera: request.camera,
					focusWell: well,
					stage: this.stage
				});
				this.recordCapture(capture);
				const event = this.emitEvent({
					device: `banana-cam-${request.camera}`,
					category: "vision",
					severity: "info",
					dispatchPolicy: "stream_only",
					summary: `Switched optical camera focus to ${request.camera}${well ? ` (well ${well})` : ""}.`,
					payload: {
						eventType: "camera_focus",
						camera: request.camera,
						focusWell: well,
						assetId: capture.assetId
					},
					media: capture
				});
				this.notifyState();
				return {
					ok: true,
					action: "focus_camera",
					summary: event.summary,
					event,
					snapshot: this.getSnapshot()
				};
			}
		}
	}
	resetState(keepRunning) {
		this.stopTimer();
		const now = (/* @__PURE__ */ new Date()).toISOString();
		this.runId = `run-${randomUUID().slice(0, 8)}`;
		this.running = keepRunning;
		this.paused = false;
		this.stage = "STAGE_1_SELF_CHECK";
		this.stageStep = 0;
		this.tickCount = 0;
		this.startedAt = now;
		this.updatedAt = now;
		this.arm = createInitialArm();
		this.wells = createInitialWells(now);
		this.rebuildWellIndex();
		this.telemetry = createInitialTelemetry(now);
		this.telemetryHistory = [{ ...this.telemetry }];
		this.alerts = [];
		this.captures = [];
		this.recentEvents = [];
		this.recordCapture(this.banana.getPresetCapture("workstation-overview"));
		if (keepRunning) this.scheduleTimer();
	}
	applyStageJump(targetStage) {
		const now = (/* @__PURE__ */ new Date()).toISOString();
		this.stage = targetStage;
		this.stageStep = 0;
		this.updatedAt = now;
		const rank = {
			STAGE_1_SELF_CHECK: 1,
			STAGE_2_ASPIRATE_DISPENSE: 2,
			STAGE_3_MIX_TRANSFER: 3,
			STAGE_4_INCUBATION_TELEMETRY: 4,
			STAGE_5_PLATE_SCAN: 5,
			COMPLETED: 6
		}[targetStage];
		for (let r = 0; r < WELL_ROWS.length; r++) {
			const row = WELL_ROWS[r];
			for (const col of WELL_COLS) {
				const well = this.wellIndex.get(`${row}${col}`);
				if (!well) continue;
				if (well.status === "bubble_alert" || well.status === "skipped") continue;
				if (rank <= 2) {
					well.status = "empty";
					well.volumeUl = 0;
					well.concentrationUm = 0;
					well.od450 = null;
					well.fluorescenceRfu = null;
					well.colorHex = "#d7f3f9";
				} else if (rank === 3) {
					well.status = "dispensed";
					well.volumeUl = TARGET_WELL_VOLUME_UL;
					well.concentrationUm = concentrationForColumn(col);
					well.colorHex = dispenseColorForWell(r, col);
					well.od450 = null;
					well.fluorescenceRfu = null;
				} else if (rank === 4) {
					well.status = "mixed";
					well.volumeUl = TARGET_WELL_VOLUME_UL;
					well.concentrationUm = concentrationForColumn(col);
					well.colorHex = dispenseColorForWell(r, col);
					well.od450 = null;
					well.fluorescenceRfu = null;
				} else if (rank === 5) {
					well.status = "incubating";
					well.volumeUl = TARGET_WELL_VOLUME_UL;
					well.concentrationUm = concentrationForColumn(col);
					well.colorHex = dispenseColorForWell(r, col);
					well.od450 = null;
					well.fluorescenceRfu = null;
				} else {
					const reading = computeAssayReading(r, col, "scanned");
					well.status = "scanned";
					well.volumeUl = TARGET_WELL_VOLUME_UL;
					well.concentrationUm = concentrationForColumn(col);
					well.od450 = reading.od450;
					well.fluorescenceRfu = reading.fluorescenceRfu;
					well.colorHex = scanColorForNormalizedSignal(reading.normalized);
				}
				well.updatedAt = now;
			}
		}
		if (targetStage === "COMPLETED") {
			this.running = false;
			this.paused = false;
			this.stopTimer();
			this.recordCapture(this.banana.getPresetCapture("plate-fluorescence-scan"));
		} else if (targetStage === "STAGE_4_INCUBATION_TELEMETRY") this.recordCapture(this.banana.getPresetCapture("incubator-telemetry-view"));
		else if (targetStage === "STAGE_5_PLATE_SCAN") this.recordCapture(this.banana.getPresetCapture("plate-fluorescence-scan"));
		else if (targetStage === "STAGE_2_ASPIRATE_DISPENSE" || targetStage === "STAGE_3_MIX_TRANSFER") this.recordCapture(this.banana.getPresetCapture("plate-dispensing"));
		else this.recordCapture(this.banana.getPresetCapture("workstation-overview"));
	}
};
// src/host/tools.ts
const NULLABLE_STRING_SCHEMA = { oneOf: [{ type: "string" }, { type: "null" }] };
const NULLABLE_NUMBER_SCHEMA = { oneOf: [{ type: "number" }, { type: "null" }] };
const CAPTURE_SUMMARY_SCHEMA = {
	type: "object",
	additionalProperties: false,
	required: [
		"assetId",
		"url",
		"localPath",
		"source",
		"model",
		"camera",
		"focusWell",
		"caption",
		"mimeType",
		"width",
		"height",
		"capturedAt"
	],
	properties: {
		assetId: { type: "string" },
		url: { type: "string" },
		localPath: { type: "string" },
		source: {
			type: "string",
			enum: ["banana-preset", "banana-live"]
		},
		model: { type: "string" },
		camera: {
			type: "string",
			enum: [...BANANA_CAMERAS]
		},
		focusWell: NULLABLE_STRING_SCHEMA,
		caption: { type: "string" },
		mimeType: {
			type: "string",
			enum: ["image/png", "image/jpeg"]
		},
		width: { type: "integer" },
		height: { type: "integer" },
		capturedAt: { type: "string" }
	}
};
const renderJsonOutput = (_args, value) => [{
	type: "text",
	text: JSON.stringify(value, null, 2)
}];
function asRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? value : {};
}
function readOptionalString(record, key) {
	const value = record[key];
	return typeof value === "string" && value.trim().length > 0 ? value.trim() : void 0;
}
function readOptionalNumber(record, key) {
	const value = record[key];
	return typeof value === "number" && Number.isFinite(value) ? value : void 0;
}
function readOptionalBoolean(record, key) {
	const value = record[key];
	return typeof value === "boolean" ? value : void 0;
}
/**
* Construct all 5 DSH Agent tool definitions strictly adhering to
* `@deepseek-ai/dsh-tools`'s enforced JSON Schema subset.
*/
function buildLabLiveToolDefinitions(simulator) {
	return [
		{
			name: "lab_live_get_status",
			description: "Inspect live state of the automated 96-well wet-lab workstation: current assay stage, 8-channel robotic arm pose/torque, CO2 incubator telemetry, active alerts, latest Nano Banana 3 camera capture, and optional well/event details.",
			parameters: {
				type: "object",
				additionalProperties: false,
				properties: {
					includeWells: {
						type: "boolean",
						description: "Include all 96 SBS microplate well states (default false to keep responses compact)."
					},
					includeEvents: {
						type: "boolean",
						description: "Include recent structured Real-World JSON events (default true)."
					},
					eventLimit: {
						type: "integer",
						description: "Maximum number of recent events to return when includeEvents is true (default 8)."
					}
				}
			},
			output: {
				schema: {
					type: "object",
					additionalProperties: false,
					required: [
						"runId",
						"running",
						"paused",
						"speed",
						"stage",
						"stageProgress",
						"tickCount",
						"completedWells",
						"arm",
						"telemetry",
						"activeAlerts",
						"latestCapture",
						"wells",
						"recentEvents"
					],
					properties: {
						runId: { type: "string" },
						running: { type: "boolean" },
						paused: { type: "boolean" },
						speed: { type: "number" },
						stage: {
							type: "string",
							enum: [...LAB_STAGE_IDS]
						},
						stageProgress: { type: "number" },
						tickCount: { type: "integer" },
						completedWells: { type: "integer" },
						arm: {
							type: "object",
							additionalProperties: false,
							required: [
								"toolState",
								"targetWell",
								"tcpMm",
								"pipetteVolumeUl",
								"torqueNm",
								"tipMounted",
								"activeChannelCount"
							],
							properties: {
								toolState: {
									type: "string",
									enum: [...ARM_TOOL_STATES]
								},
								targetWell: NULLABLE_STRING_SCHEMA,
								tcpMm: {
									type: "object",
									additionalProperties: false,
									required: [
										"x",
										"y",
										"z"
									],
									properties: {
										x: { type: "number" },
										y: { type: "number" },
										z: { type: "number" }
									}
								},
								pipetteVolumeUl: { type: "number" },
								torqueNm: { type: "number" },
								tipMounted: { type: "boolean" },
								activeChannelCount: { type: "integer" }
							}
						},
						telemetry: {
							type: "object",
							additionalProperties: false,
							required: [
								"incubatorTempC",
								"targetTempC",
								"co2Pct",
								"targetCo2Pct",
								"humidityPct",
								"pipettePressurePa",
								"armTorquePeakNm",
								"tempDriftActive"
							],
							properties: {
								incubatorTempC: { type: "number" },
								targetTempC: { type: "number" },
								co2Pct: { type: "number" },
								targetCo2Pct: { type: "number" },
								humidityPct: { type: "number" },
								pipettePressurePa: { type: "number" },
								armTorquePeakNm: { type: "number" },
								tempDriftActive: { type: "boolean" }
							}
						},
						activeAlerts: {
							type: "array",
							items: {
								type: "object",
								additionalProperties: false,
								required: [
									"alertId",
									"code",
									"kind",
									"severity",
									"device",
									"well",
									"title",
									"message",
									"recommendedTool",
									"recommendedArgs"
								],
								properties: {
									alertId: { type: "string" },
									code: { type: "string" },
									kind: {
										type: "string",
										enum: [...LAB_ANOMALY_KINDS]
									},
									severity: {
										type: "string",
										enum: ["warning", "critical"]
									},
									device: { type: "string" },
									well: NULLABLE_STRING_SCHEMA,
									title: { type: "string" },
									message: { type: "string" },
									recommendedTool: { type: "string" },
									recommendedArgs: {
										type: "object",
										additionalProperties: true
									}
								}
							}
						},
						latestCapture: { oneOf: [CAPTURE_SUMMARY_SCHEMA, { type: "null" }] },
						wells: {
							type: "array",
							items: {
								type: "object",
								additionalProperties: false,
								required: [
									"id",
									"status",
									"volumeUl",
									"targetVolumeUl",
									"concentrationUm",
									"od450",
									"fluorescenceRfu"
								],
								properties: {
									id: { type: "string" },
									status: { type: "string" },
									volumeUl: { type: "number" },
									targetVolumeUl: { type: "number" },
									concentrationUm: { type: "number" },
									od450: NULLABLE_NUMBER_SCHEMA,
									fluorescenceRfu: NULLABLE_NUMBER_SCHEMA
								}
							}
						},
						recentEvents: {
							type: "array",
							items: {
								type: "object",
								additionalProperties: false,
								required: [
									"eventId",
									"seq",
									"ts",
									"stage",
									"device",
									"category",
									"severity",
									"summary"
								],
								properties: {
									eventId: { type: "string" },
									seq: { type: "integer" },
									ts: { type: "string" },
									stage: {
										type: "string",
										enum: [...LAB_STAGE_IDS]
									},
									device: { type: "string" },
									category: { type: "string" },
									severity: {
										type: "string",
										enum: [
											"info",
											"warning",
											"critical"
										]
									},
									summary: { type: "string" }
								}
							}
						}
					}
				},
				render: renderJsonOutput
			},
			isConcurrencySafe: () => true,
			execute: async (rawArgs) => {
				const args = asRecord(rawArgs);
				const includeWells = readOptionalBoolean(args, "includeWells") ?? false;
				const includeEvents = readOptionalBoolean(args, "includeEvents") ?? true;
				const rawLimit = readOptionalNumber(args, "eventLimit");
				const eventLimit = rawLimit !== void 0 ? Math.max(1, Math.min(50, Math.floor(rawLimit))) : 8;
				const snapshot = simulator.getSnapshot();
				const activeAlerts = snapshot.alerts.filter((a) => a.active).map((a) => ({
					alertId: a.alertId,
					code: a.code,
					kind: a.kind,
					severity: a.severity,
					device: a.device,
					well: a.well,
					title: a.title,
					message: a.message,
					recommendedTool: a.recommendedTool,
					recommendedArgs: a.recommendedArgs
				}));
				const latestCapture = snapshot.latestCapture ? {
					assetId: snapshot.latestCapture.assetId,
					url: snapshot.latestCapture.url,
					localPath: snapshot.latestCapture.localPath,
					source: snapshot.latestCapture.source,
					model: snapshot.latestCapture.model,
					camera: snapshot.latestCapture.camera,
					focusWell: snapshot.latestCapture.focusWell,
					caption: snapshot.latestCapture.caption,
					mimeType: snapshot.latestCapture.mimeType,
					width: snapshot.latestCapture.width,
					height: snapshot.latestCapture.height,
					capturedAt: snapshot.latestCapture.capturedAt
				} : null;
				const wells = includeWells ? snapshot.wells.map((w) => ({
					id: w.id,
					status: w.status,
					volumeUl: w.volumeUl,
					targetVolumeUl: w.targetVolumeUl,
					concentrationUm: w.concentrationUm,
					od450: w.od450,
					fluorescenceRfu: w.fluorescenceRfu
				})) : [];
				const recentEvents = includeEvents ? snapshot.recentEvents.slice(-eventLimit).map((e) => ({
					eventId: e.eventId,
					seq: e.seq,
					ts: e.ts,
					stage: e.stage,
					device: e.device,
					category: e.category,
					severity: e.severity,
					summary: e.summary
				})) : [];
				return {
					runId: snapshot.runId,
					running: snapshot.running,
					paused: snapshot.paused,
					speed: snapshot.speed,
					stage: snapshot.stage,
					stageProgress: snapshot.stageProgress,
					tickCount: snapshot.tickCount,
					completedWells: snapshot.completedWells,
					arm: {
						toolState: snapshot.arm.toolState,
						targetWell: snapshot.arm.targetWell,
						tcpMm: {
							x: snapshot.arm.tcpMm.x,
							y: snapshot.arm.tcpMm.y,
							z: snapshot.arm.tcpMm.z
						},
						pipetteVolumeUl: snapshot.arm.pipetteVolumeUl,
						torqueNm: snapshot.arm.torqueNm,
						tipMounted: snapshot.arm.tipMounted,
						activeChannelCount: snapshot.arm.activeChannelCount
					},
					telemetry: {
						incubatorTempC: snapshot.telemetry.incubatorTempC,
						targetTempC: snapshot.telemetry.targetTempC,
						co2Pct: snapshot.telemetry.co2Pct,
						targetCo2Pct: snapshot.telemetry.targetCo2Pct,
						humidityPct: snapshot.telemetry.humidityPct,
						pipettePressurePa: snapshot.telemetry.pipettePressurePa,
						armTorquePeakNm: snapshot.telemetry.armTorquePeakNm,
						tempDriftActive: snapshot.telemetry.tempDriftActive
					},
					activeAlerts,
					latestCapture,
					wells,
					recentEvents
				};
			}
		},
		{
			name: "lab_live_control_run",
			description: "Control the wet-lab assay lifecycle: start, pause, resume, step one tick, reset, adjust playback speed, jump to a stage, or inject a test anomaly.",
			parameters: {
				type: "object",
				additionalProperties: false,
				required: ["action"],
				properties: {
					action: {
						type: "string",
						enum: [
							"start",
							"pause",
							"resume",
							"step",
							"reset",
							"set_speed",
							"jump_stage",
							"inject_anomaly"
						],
						description: "Run control action to execute."
					},
					speed: {
						type: "number",
						description: "Speed multiplier (0.25 to 8) when action is set_speed."
					},
					stage: {
						type: "string",
						enum: [...LAB_STAGE_IDS],
						description: "Destination stage when action is jump_stage."
					},
					anomalyKind: {
						type: "string",
						enum: [...LAB_ANOMALY_KINDS],
						description: "Anomaly kind when action is inject_anomaly."
					},
					well: {
						type: "string",
						description: "Optional 96-well id (e.g. C4) when action is inject_anomaly with bubble."
					}
				}
			},
			output: {
				schema: {
					type: "object",
					additionalProperties: false,
					required: [
						"ok",
						"action",
						"runId",
						"running",
						"paused",
						"speed",
						"stage",
						"stageProgress",
						"summary"
					],
					properties: {
						ok: { type: "boolean" },
						action: { type: "string" },
						runId: { type: "string" },
						running: { type: "boolean" },
						paused: { type: "boolean" },
						speed: { type: "number" },
						stage: {
							type: "string",
							enum: [...LAB_STAGE_IDS]
						},
						stageProgress: { type: "number" },
						summary: { type: "string" }
					}
				},
				render: renderJsonOutput
			},
			execute: async (rawArgs) => {
				const args = asRecord(rawArgs);
				const action = readOptionalString(args, "action") ?? "step";
				let result;
				switch (action) {
					case "start":
					case "pause":
					case "resume":
					case "reset":
					case "step":
						result = simulator.controlRun({ action });
						break;
					case "set_speed":
						result = simulator.controlRun({
							action: "set_speed",
							speed: readOptionalNumber(args, "speed") ?? 1
						});
						break;
					case "jump_stage": {
						const stage = readOptionalString(args, "stage");
						const validStage = stage && LAB_STAGE_IDS.includes(stage) ? stage : "STAGE_1_SELF_CHECK";
						result = simulator.controlRun({
							action: "jump_stage",
							stage: validStage
						});
						break;
					}
					case "inject_anomaly": {
						const kind = readOptionalString(args, "anomalyKind");
						const validKind = kind && LAB_ANOMALY_KINDS.includes(kind) ? kind : "bubble";
						result = simulator.controlRun({
							action: "inject_anomaly",
							kind: validKind,
							well: readOptionalString(args, "well")
						});
						break;
					}
					default: throw new Error(`Unsupported lab_live_control_run action "${action}"`);
				}
				return {
					ok: result.ok,
					action: result.action,
					runId: result.snapshot.runId,
					running: result.snapshot.running,
					paused: result.snapshot.paused,
					speed: result.snapshot.speed,
					stage: result.snapshot.stage,
					stageProgress: result.snapshot.stageProgress,
					summary: result.summary
				};
			}
		},
		{
			name: "lab_live_command_arm",
			description: "Send a physical recovery or motion command to the 8-channel liquid-handling robotic arm: home gantry, clear torque E-stop, re-aspirate/re-dispense a well with bubble shortfall, retry dispense, or skip a well.",
			parameters: {
				type: "object",
				additionalProperties: false,
				required: ["command"],
				properties: {
					command: {
						type: "string",
						enum: [
							"home",
							"clear_estop",
							"reaspirate_well",
							"retry_dispense",
							"skip_well"
						],
						description: "Robotic arm action to execute."
					},
					well: {
						type: "string",
						description: "Target 96-well plate coordinate such as C4 (for well-targeted commands)."
					},
					volumeUl: {
						type: "number",
						description: "Target dispense volume in microliters (default 100)."
					},
					replaceTip: {
						type: "boolean",
						description: "Replace pipette tip before re-aspirating (default false)."
					},
					reason: {
						type: "string",
						description: "Concise diagnostic justification logged into the Real-World JSON stream."
					}
				}
			},
			output: {
				schema: {
					type: "object",
					additionalProperties: false,
					required: [
						"ok",
						"command",
						"well",
						"armToolState",
						"torqueNm",
						"resolvedAlertIds",
						"paused",
						"running",
						"summary"
					],
					properties: {
						ok: { type: "boolean" },
						command: {
							type: "string",
							enum: [
								"home",
								"clear_estop",
								"reaspirate_well",
								"retry_dispense",
								"skip_well"
							]
						},
						well: NULLABLE_STRING_SCHEMA,
						armToolState: {
							type: "string",
							enum: [...ARM_TOOL_STATES]
						},
						torqueNm: { type: "number" },
						resolvedAlertIds: {
							type: "array",
							items: { type: "string" }
						},
						paused: { type: "boolean" },
						running: { type: "boolean" },
						summary: { type: "string" }
					}
				},
				render: renderJsonOutput
			},
			execute: async (rawArgs) => {
				const args = asRecord(rawArgs);
				const command = readOptionalString(args, "command");
				if (command !== "home" && command !== "clear_estop" && command !== "reaspirate_well" && command !== "retry_dispense" && command !== "skip_well") throw new Error(`Invalid arm command "${String(args.command)}"`);
				const res = simulator.commandArm({
					command,
					well: readOptionalString(args, "well"),
					volumeUl: readOptionalNumber(args, "volumeUl"),
					replaceTip: readOptionalBoolean(args, "replaceTip"),
					reason: readOptionalString(args, "reason"),
					actor: "agent"
				});
				return {
					ok: res.ok,
					command: res.command,
					well: res.well,
					armToolState: res.armToolState,
					torqueNm: res.torqueNm,
					resolvedAlertIds: res.resolvedAlertIds,
					paused: res.paused,
					running: res.running,
					summary: res.summary
				};
			}
		},
		{
			name: "lab_live_adjust_telemetry",
			description: "Stabilize CO2 incubator temperature and gas setpoints and reset thermal drift alerts (e.g. targetTempC: 37.0, resetDrift: true).",
			parameters: {
				type: "object",
				additionalProperties: false,
				properties: {
					targetTempC: {
						type: "number",
						description: "Target incubator temperature setpoint in Celsius (e.g. 37.0)."
					},
					co2Pct: {
						type: "number",
						description: "Target CO2 gas percentage setpoint (e.g. 5.0)."
					},
					resetDrift: {
						type: "boolean",
						description: "Reset active thermal drift fault and re-lock PID loop (default true)."
					},
					reason: {
						type: "string",
						description: "Concise diagnostic reason recorded in the Real-World JSON stream."
					}
				}
			},
			output: {
				schema: {
					type: "object",
					additionalProperties: false,
					required: [
						"ok",
						"incubatorTempC",
						"targetTempC",
						"co2Pct",
						"targetCo2Pct",
						"tempDriftActive",
						"resolvedAlertIds",
						"summary"
					],
					properties: {
						ok: { type: "boolean" },
						incubatorTempC: { type: "number" },
						targetTempC: { type: "number" },
						co2Pct: { type: "number" },
						targetCo2Pct: { type: "number" },
						tempDriftActive: { type: "boolean" },
						resolvedAlertIds: {
							type: "array",
							items: { type: "string" }
						},
						summary: { type: "string" }
					}
				},
				render: renderJsonOutput
			},
			execute: async (rawArgs) => {
				const args = asRecord(rawArgs);
				const res = simulator.adjustTelemetry({
					targetTempC: readOptionalNumber(args, "targetTempC"),
					co2Pct: readOptionalNumber(args, "co2Pct"),
					resetDrift: readOptionalBoolean(args, "resetDrift") ?? true,
					reason: readOptionalString(args, "reason"),
					actor: "agent"
				});
				return {
					ok: res.ok,
					incubatorTempC: res.incubatorTempC,
					targetTempC: res.targetTempC,
					co2Pct: res.co2Pct,
					targetCo2Pct: res.targetCo2Pct,
					tempDriftActive: res.tempDriftActive,
					resolvedAlertIds: res.resolvedAlertIds,
					summary: res.summary
				};
			}
		},
		{
			name: "lab_live_capture_banana",
			description: "Capture a high-resolution optical inspection photograph from one of the workstation Nano Banana 3 cameras (overhead, well_closeup, plate_scan, incubator, arm_closeup).",
			parameters: {
				type: "object",
				additionalProperties: false,
				properties: {
					camera: {
						type: "string",
						enum: [...BANANA_CAMERAS],
						description: "Optical camera angle to capture (default overhead)."
					},
					focusWell: {
						type: "string",
						description: "Optional 96-well target id to focus inspection on (e.g. C4)."
					},
					promptHint: {
						type: "string",
						description: "Optional visual focus description for live Nano Banana 3 generation."
					},
					forcePresetFallback: {
						type: "boolean",
						description: "Force verified pre-generated cleanroom asset instead of live Gemini image call."
					}
				}
			},
			output: {
				schema: {
					type: "object",
					additionalProperties: false,
					required: [
						"ok",
						"assetId",
						"url",
						"localPath",
						"source",
						"model",
						"camera",
						"focusWell",
						"caption",
						"mimeType",
						"width",
						"height",
						"capturedAt"
					],
					properties: {
						ok: { type: "boolean" },
						assetId: { type: "string" },
						url: { type: "string" },
						localPath: { type: "string" },
						source: {
							type: "string",
							enum: ["banana-preset", "banana-live"]
						},
						model: { type: "string" },
						camera: {
							type: "string",
							enum: [...BANANA_CAMERAS]
						},
						focusWell: NULLABLE_STRING_SCHEMA,
						caption: { type: "string" },
						mimeType: {
							type: "string",
							enum: ["image/png", "image/jpeg"]
						},
						width: { type: "integer" },
						height: { type: "integer" },
						capturedAt: { type: "string" }
					}
				},
				render: renderJsonOutput
			},
			execute: async (rawArgs) => {
				const args = asRecord(rawArgs);
				const rawCamera = readOptionalString(args, "camera");
				const camera = rawCamera && BANANA_CAMERAS.includes(rawCamera) ? rawCamera : "overhead";
				const { capture } = await simulator.triggerCapture({
					camera,
					focusWell: readOptionalString(args, "focusWell") ?? null,
					promptHint: readOptionalString(args, "promptHint"),
					forcePresetFallback: readOptionalBoolean(args, "forcePresetFallback"),
					notifyAgent: false,
					actor: "agent"
				});
				return {
					ok: true,
					assetId: capture.assetId,
					url: capture.url,
					localPath: capture.localPath,
					source: capture.source,
					model: capture.model,
					camera: capture.camera,
					focusWell: capture.focusWell,
					caption: capture.caption,
					mimeType: capture.mimeType,
					width: capture.width,
					height: capture.height,
					capturedAt: capture.capturedAt
				};
			}
		}
	];
}
/** Register all 5 `lab_live_*` tools on DSH `ctx.tools` and return a combined disposer. */
function registerLabLiveTools(tools, simulator) {
	const disposers = buildLabLiveToolDefinitions(simulator).map((def) => tools.register(def));
	return () => {
		for (const dispose of disposers) try {
			dispose();
		} catch {}
	};
}
/** Register a concise system-prompt section instructing the Main Agent how to act on live wet-lab notices. */
function registerLabLivePromptSection(systemPrompt) {
	return systemPrompt.section({
		name: "transo-lab-live:wet-lab-agent",
		order: 3200,
		interpolate: false,
		text: [
			"## Transo Lab Live Wet-Lab Instrumentation",
			"Incoming notices tagged `transo-lab-live` carry live Real-World JSON telemetry and optical Nano Banana 3 camera captures from an automated 96-well liquid-handling workstation.",
			"When alerted to a physical anomaly or stage completion:",
			"- Diagnose the exact failure from the structured JSON payload (and attached optical image if available) or call `lab_live_get_status`.",
			"- For `LIQUID_SHORTFALL_BUBBLE`, recover the well via `lab_live_command_arm` (`reaspirate_well` or `retry_dispense`, or `skip_well` if unrecoverable).",
			"- For `INCUBATOR_TEMP_DRIFT`, stabilize setpoints and clear drift via `lab_live_adjust_telemetry` (`targetTempC: 37.0, resetDrift: true`).",
			"- For `ARM_TORQUE_COLLISION`, verify clearance and recover via `lab_live_command_arm` (`clear_estop`).",
			"- Use `lab_live_capture_banana` when additional optical QC confirmation is helpful, then report concise root-cause and recovery verification."
		].join("\n")
	});
}
// src/host/index.ts
const name = PLUGIN_ID;
const hostConfigSchema = LabPluginConfigSchema.extend({
	bananaApiKey: z.string().optional(),
	dataDir: z.string().optional()
});
function readService(ctx, serviceName) {
	if (typeof ctx.get === "function") {
		const value = ctx.get(serviceName);
		if (value !== void 0) return value;
	}
	return ctx[serviceName];
}
function injectOptional(ctx, deps, callback) {
	if (typeof ctx.inject === "function") {
		ctx.inject(deps, callback);
		return;
	}
	if (deps.every((dep) => readService(ctx, dep) !== void 0)) callback(ctx);
}
/**
* Host Cordis entry point compiled to `lib/index.js`.
* Mounts the wet-lab digital-twin simulator, Google Nano Banana 3 service,
* DSH Main Agent wakeup bridge, 5 autonomous agent tools, system prompt guidance,
* and HTTP/SSE API routes.
*/
function apply(ctx, rawConfig = {}) {
	const config = hostConfigSchema.parse(rawConfig ?? {});
	const logger = ctx.logger(PLUGIN_ID);
	if (!config.enabled) {
		logger.info("%s is disabled by config", PLUGIN_ID);
		return;
	}
	const lifetime = new AbortController();
	const banana = new Banana3ContentService({
		model: config.bananaModel,
		apiBaseUrl: config.bananaApiBaseUrl,
		apiKey: config.bananaApiKey,
		dataDir: config.dataDir,
		logger
	});
	let simulatorRef;
	const agentBridge = new AgentBridge({
		banana,
		autoCallAgent: config.autoCallAgent,
		wakeupCooldownMs: config.wakeupCooldownMs,
		logger,
		onReceiptUpdate: (eventId, receipt) => {
			simulatorRef?.updateEventReceipt(eventId, receipt);
		}
	});
	const simulator = new LabLiveSimulator({
		banana,
		getConfigView: () => agentBridge.getConfigView()
	});
	simulatorRef = simulator;
	const stopEventBridge = simulator.onEvent((event) => {
		agentBridge.handleEvent(event).catch((error) => {
			logger.warn("Agent bridge dispatch error on event %s: %s", event.eventId, error instanceof Error ? error.message : String(error));
		});
	});
	injectOptional(ctx, ["agents"], (agentsCtx) => {
		const registry = readService(agentsCtx, "agents");
		if (!registry || typeof registry.get !== "function" || typeof registry.list !== "function") return;
		agentsCtx.effect(() => {
			agentBridge.setAgentRegistry(registry);
			const offCreated = typeof agentsCtx.on === "function" ? agentsCtx.on("agent/created", (payload) => {
				try {
					const agent = payload?.agent;
					if (agent && typeof agent.id === "string") agentBridge.handleAgentCreated(agent);
				} catch {}
			}) : void 0;
			const offDisposed = typeof agentsCtx.on === "function" ? agentsCtx.on("agent/disposed", (payload) => {
				try {
					const agent = payload?.agent;
					if (agent && typeof agent.id === "string") agentBridge.handleAgentDisposed(agent);
				} catch {}
			}) : void 0;
			return () => {
				if (typeof offCreated === "function") offCreated();
				if (typeof offDisposed === "function") offDisposed();
				agentBridge.setAgentRegistry(void 0);
			};
		}, `${PLUGIN_ID}: agents`);
	});
	injectOptional(ctx, ["llm"], (llmCtx) => {
		const llm = readService(llmCtx, "llm");
		if (!llm) return;
		llmCtx.effect(() => {
			agentBridge.setLlmService(llm);
			return () => {
				agentBridge.setLlmService(void 0);
			};
		}, `${PLUGIN_ID}: llm`);
	});
	injectOptional(ctx, ["attachments"], (attCtx) => {
		const attachments = readService(attCtx, "attachments");
		if (!attachments) return;
		attCtx.effect(() => {
			agentBridge.setAttachmentService(attachments);
			return () => {
				agentBridge.setAttachmentService(void 0);
			};
		}, `${PLUGIN_ID}: attachments`);
	});
	injectOptional(ctx, ["tools"], (toolsCtx) => {
		const tools = readService(toolsCtx, "tools");
		if (!tools || typeof tools.register !== "function") return;
		toolsCtx.effect(() => registerLabLiveTools(tools, simulator), `${PLUGIN_ID}: tools`);
	});
	injectOptional(ctx, ["systemPrompt"], (promptCtx) => {
		const systemPrompt = readService(promptCtx, "systemPrompt");
		if (!systemPrompt || typeof systemPrompt.section !== "function") return;
		promptCtx.effect(() => registerLabLivePromptSection(systemPrompt), `${PLUGIN_ID}: system-prompt`);
	});
	injectOptional(ctx, ["connection"], (connCtx) => {
		const connection = readService(connCtx, "connection");
		if (!connection || typeof connection.fetch?.register !== "function") return;
		connCtx.effect(() => registerRoutes(connection, {
			simulator,
			banana,
			agentBridge,
			signal: lifetime.signal
		}), `${PLUGIN_ID}: routes`);
	});
	if (config.autoStart) simulator.controlRun({ action: "start" });
	ctx.effect(() => () => {
		lifetime.abort();
		stopEventBridge();
		simulator.dispose();
	}, `${PLUGIN_ID}: dispose`);
	logger.info("%s host mounted (autoStart=%s, autoCallAgent=%s, bananaModel=%s, liveConfigured=%s)", PLUGIN_ID, config.autoStart, config.autoCallAgent, banana.getModel(), banana.isLiveConfigured());
}
export { apply, name };
