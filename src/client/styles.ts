/**
 * Idempotent theme-aware stylesheet injector for @transo/transo-lab-live.
 *
 * Strictly follows Transo DSH Plugin UI Conventions:
 * - Resolves ALL colors through official --dsw-alias-* tokens first, with dark-aware
 *   fallbacks under :is(.dark, [data-ds-dark-theme], [data-theme="dark"]).
 * - Scopes box-sizing: border-box to .labLiveRoot, .labLiveRoot * so controls in toolbars
 *   keep identical rendered heights inside the DSH host.
 * - Single <style id="transo-lab-live-styles" data-transo-lab-live="1"> injected once.
 */

const STYLE_ID = 'transo-lab-live-styles'

const CSS_TEXT = `
/* ---------------------------------------------------------------------------
   Theme Token Bridge (DSH --dsw-alias-* first, dark-aware fallbacks)
   --------------------------------------------------------------------------- */
.labLiveRoot,
.labLiveOverlayHost {
  --ll-bg-base: var(--dsw-alias-bg-base, #ffffff);
  --ll-bg-surface: var(--dsw-alias-bg-layer-1, #ffffff);
  --ll-bg-elevated: var(--dsw-alias-bg-layer-2, #f8fafc);
  --ll-bg-card: var(--dsw-alias-card-fill, #f4f6f9);
  --ll-bg-card-hover: var(--dsw-alias-card-fill-hover, #ebeff5);
  --ll-bg-code: var(--dsw-alias-markdown-code-block, #f5f7fa);
  --ll-bg-hover: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, 0.06));
  --ll-bg-active: var(--dsw-alias-interactive-bg-active, rgba(38, 49, 72, 0.1));
  --ll-border-subtle: var(--dsw-alias-border-l1, rgba(15, 23, 42, 0.06));
  --ll-border: var(--dsw-alias-border-l2, rgba(15, 23, 42, 0.1));
  --ll-border-strong: var(--dsw-alias-border-l3, rgba(15, 23, 42, 0.14));
  --ll-text-primary: var(--dsw-alias-label-primary, #0f172a);
  --ll-text-secondary: var(--dsw-alias-label-secondary, #475569);
  --ll-text-tertiary: var(--dsw-alias-label-tertiary, #64748b);
  --ll-text-on-color: var(--dsw-alias-label-on-color, #ffffff);
  --ll-brand: var(--dsw-alias-state-business-primary, #2563eb);
  --ll-brand-soft: var(--dsw-alias-state-business-tertiary, rgba(37, 99, 235, 0.12));
  --ll-success: var(--dsw-alias-state-success-primary, #16a34a);
  --ll-success-soft: var(--dsw-alias-state-success-tertiary, rgba(22, 163, 74, 0.12));
  --ll-warn: var(--dsw-alias-state-warn-primary, #d97706);
  --ll-warn-label: var(--dsw-alias-state-warn-label, #b45309);
  --ll-warn-soft: var(--dsw-alias-state-warn-tertiary, rgba(217, 119, 6, 0.14));
  --ll-error: var(--dsw-alias-state-error-primary, #dc2626);
  --ll-error-soft: var(--dsw-alias-interactive-bg-hover-danger, rgba(220, 38, 38, 0.12));
  --ll-violet: var(--dsw-alias-state-done-primary, #7c3aed);
  --ll-cyan: #0891b2;
  --ll-cyan-soft: rgba(8, 145, 178, 0.12);
  --ll-toast-bg: var(--dsw-alias-toast-bg, #1e293b);
  --ll-toast-fg: var(--dsw-alias-toast-label, #f8fafc);
  --ll-mask: var(--dsw-alias-bg-mask-1, rgba(15, 23, 42, 0.36));
  --ll-json-prop: var(--dsw-alias-json-tree-property, #7c3aed);
  --ll-json-str: var(--dsw-alias-json-tree-string, #b91c1c);
  --ll-json-num: var(--dsw-alias-json-tree-number, #1d4ed8);
  --ll-json-kw: var(--dsw-alias-json-tree-keyword, #0f766e);
  --ll-json-punct: var(--dsw-alias-json-tree-punctuation, #475569);
  --ll-canvas-bg: #eef4fa;
  --ll-hud-bg: rgba(255, 255, 255, 0.84);
  --ll-hud-border: rgba(15, 23, 42, 0.12);
  --ll-hud-fg: #0f172a;
  --ll-hud-muted: #475569;
  --ll-shadow-sm: 0 1px 3px rgba(15, 23, 42, 0.08);
  --ll-shadow-lg: 0 12px 32px rgba(15, 23, 42, 0.18);
  --ll-font-sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "PingFang SC", "Segoe UI", sans-serif;
  --ll-font-mono: ui-monospace, "SFMono-Regular", "JetBrains Mono", Menlo, Monaco, Consolas, monospace;
}

:is(.dark, [data-ds-dark-theme], [data-theme="dark"]) .labLiveRoot,
:is(.dark, [data-ds-dark-theme], [data-theme="dark"]) .labLiveOverlayHost,
:is(.dark, [data-ds-dark-theme], [data-theme="dark"]).labLiveRoot,
:is(.dark, [data-ds-dark-theme], [data-theme="dark"]).labLiveOverlayHost {
  --ll-bg-base: var(--dsw-alias-bg-base, #0b101b);
  --ll-bg-surface: var(--dsw-alias-bg-layer-1, #111827);
  --ll-bg-elevated: var(--dsw-alias-bg-layer-2, #151e2e);
  --ll-bg-card: var(--dsw-alias-card-fill, #172033);
  --ll-bg-card-hover: var(--dsw-alias-card-fill-hover, #1e293b);
  --ll-bg-code: var(--dsw-alias-markdown-code-block, #0d1422);
  --ll-bg-hover: var(--dsw-alias-interactive-bg-hover, rgba(255, 255, 255, 0.08));
  --ll-bg-active: var(--dsw-alias-interactive-bg-active, rgba(255, 255, 255, 0.14));
  --ll-border-subtle: var(--dsw-alias-border-l1, rgba(255, 255, 255, 0.06));
  --ll-border: var(--dsw-alias-border-l2, rgba(255, 255, 255, 0.12));
  --ll-border-strong: var(--dsw-alias-border-l3, rgba(255, 255, 255, 0.18));
  --ll-text-primary: var(--dsw-alias-label-primary, #f1f5f9);
  --ll-text-secondary: var(--dsw-alias-label-secondary, #cbd5e1);
  --ll-text-tertiary: var(--dsw-alias-label-tertiary, #94a3b8);
  --ll-text-on-color: var(--dsw-alias-label-on-color, #ffffff);
  --ll-brand: var(--dsw-alias-state-business-primary, #60a5fa);
  --ll-brand-soft: var(--dsw-alias-state-business-tertiary, rgba(59, 130, 246, 0.18));
  --ll-success: var(--dsw-alias-state-success-primary, #34d399);
  --ll-success-soft: var(--dsw-alias-state-success-tertiary, rgba(16, 185, 129, 0.16));
  --ll-warn: var(--dsw-alias-state-warn-primary, #f59e0b);
  --ll-warn-label: var(--dsw-alias-state-warn-secondary, #fbbf24);
  --ll-warn-soft: var(--dsw-alias-state-warn-tertiary, rgba(245, 158, 11, 0.18));
  --ll-error: var(--dsw-alias-state-error-primary, #f87171);
  --ll-error-soft: var(--dsw-alias-interactive-bg-hover-danger, rgba(248, 113, 113, 0.16));
  --ll-violet: var(--dsw-alias-state-done-primary, #a78bfa);
  --ll-cyan: #22d3ee;
  --ll-cyan-soft: rgba(34, 211, 238, 0.14);
  --ll-toast-bg: var(--dsw-alias-toast-bg, #182234);
  --ll-toast-fg: var(--dsw-alias-toast-label, #f8fafc);
  --ll-mask: var(--dsw-alias-bg-mask-1, rgba(0, 0, 0, 0.56));
  --ll-json-prop: var(--dsw-alias-json-tree-property, #5db0d7);
  --ll-json-str: var(--dsw-alias-json-tree-string, #f28b82);
  --ll-json-num: var(--dsw-alias-json-tree-number, #99c8ff);
  --ll-json-kw: var(--dsw-alias-json-tree-keyword, #c4b5fd);
  --ll-json-punct: var(--dsw-alias-json-tree-punctuation, #94a3b8);
  --ll-canvas-bg: #070d18;
  --ll-hud-bg: rgba(9, 15, 28, 0.78);
  --ll-hud-border: rgba(148, 163, 184, 0.22);
  --ll-hud-fg: #f1f5f9;
  --ll-hud-muted: #94a3b8;
  --ll-shadow-sm: 0 2px 6px rgba(0, 0, 0, 0.32);
  --ll-shadow-lg: 0 16px 40px rgba(0, 0, 0, 0.52);
}

/* Strictly scoped box-sizing so DSH host toolbar divs/buttons align identically */
.labLiveRoot,
.labLiveRoot *,
.labLiveOverlayHost,
.labLiveOverlayHost * {
  box-sizing: border-box;
}

.labLiveRoot {
  container-type: size;
  container-name: lab-live-panel;
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--ll-bg-surface);
  color: var(--ll-text-primary);
  font-family: var(--ll-font-sans);
  font-size: 12px;
  line-height: 1.4;
}

/* ---------------------------------------------------------------------------
   Top Control Bar (Strict uniform 28px height for buttons/pills/switches)
   --------------------------------------------------------------------------- */
.ll-topbar {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--ll-border);
  background: var(--ll-bg-elevated);
}

.ll-topbar-group {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  flex-wrap: wrap;
}

.ll-live-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 8px;
  border-radius: 7px;
  border: 1px solid var(--ll-border);
  background: var(--ll-bg-card);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.03em;
  color: var(--ll-text-primary);
  white-space: nowrap;
}

.ll-live-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--ll-success);
  box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.55);
  animation: llPulse 2s infinite;
}

.ll-live-dot.is-paused {
  background: var(--ll-warn);
  animation: none;
}

.ll-live-dot.is-offline {
  background: var(--ll-error);
  animation: none;
}

.ll-live-dot.is-alert {
  background: var(--ll-error);
  box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.65);
  animation: llPulseDanger 1.15s infinite;
}

@keyframes llPulse {
  0% { box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.55); }
  70% { box-shadow: 0 0 0 6px rgba(16, 185, 129, 0); }
  100% { box-shadow: 0 0 0 0 rgba(16, 185, 129, 0); }
}

@keyframes llPulseDanger {
  0% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.65); }
  70% { box-shadow: 0 0 0 7px rgba(239, 68, 68, 0); }
  100% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0); }
}

.ll-stage-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 9px;
  border-radius: 7px;
  border: 1px solid var(--ll-border);
  background: var(--ll-bg-card);
  color: var(--ll-text-primary);
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
}

.ll-stage-bar {
  width: 34px;
  height: 4px;
  border-radius: 99px;
  background: var(--ll-border);
  overflow: hidden;
}

.ll-stage-bar-fill {
  height: 100%;
  border-radius: 99px;
  background: linear-gradient(90deg, var(--ll-cyan), var(--ll-brand));
  transition: width 240ms ease;
}

.ll-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 28px;
  padding: 0 8px;
  border-radius: 7px;
  border: 1px solid var(--ll-border);
  background: var(--ll-bg-surface);
  color: var(--ll-text-primary);
  font-family: inherit;
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease, transform 80ms ease;
}

.ll-btn:hover:not(:disabled) {
  background: var(--ll-bg-hover);
  border-color: var(--ll-border-strong);
}

.ll-btn:active:not(:disabled) {
  transform: translateY(0.5px);
}

.ll-btn:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}

.ll-btn-icon {
  width: 28px;
  padding: 0;
}

.ll-btn-primary {
  border-color: transparent;
  background: var(--ll-brand);
  color: var(--ll-text-on-color);
}

.ll-btn-primary:hover:not(:disabled) {
  background: var(--ll-brand);
  filter: brightness(1.08);
  border-color: transparent;
}

.ll-btn-warn {
  border-color: color-mix(in srgb, var(--ll-warn) 38%, transparent);
  background: var(--ll-warn-soft);
  color: var(--ll-warn-label);
}

.ll-btn-warn:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--ll-warn) 60%, transparent);
  background: color-mix(in srgb, var(--ll-warn) 22%, transparent);
}

.ll-btn-danger {
  border-color: color-mix(in srgb, var(--ll-error) 40%, transparent);
  background: var(--ll-error-soft);
  color: var(--ll-error);
}

.ll-btn-danger:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--ll-error) 65%, transparent);
  background: color-mix(in srgb, var(--ll-error) 22%, transparent);
}

.ll-btn-cyan {
  border-color: color-mix(in srgb, var(--ll-cyan) 40%, transparent);
  background: var(--ll-cyan-soft);
  color: var(--ll-cyan);
}

.ll-btn-cyan:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--ll-cyan) 65%, transparent);
  background: color-mix(in srgb, var(--ll-cyan) 22%, transparent);
}

.ll-btn-xs {
  height: 22px;
  padding: 0 7px;
  border-radius: 5px;
  font-size: 11px;
}

.ll-speed-group {
  display: inline-flex;
  align-items: center;
  height: 28px;
  padding: 2px;
  border-radius: 7px;
  border: 1px solid var(--ll-border);
  background: var(--ll-bg-card);
  gap: 2px;
}

.ll-speed-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 22px;
  padding: 0 6px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--ll-text-tertiary);
  font-family: var(--ll-font-mono);
  font-size: 10.5px;
  font-weight: 600;
  cursor: pointer;
}

.ll-speed-btn.is-active {
  background: var(--ll-bg-surface);
  color: var(--ll-text-primary);
  box-shadow: var(--ll-shadow-sm);
}

.ll-switch-wrap {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 8px;
  border-radius: 7px;
  border: 1px solid var(--ll-border);
  background: var(--ll-bg-card);
  font-size: 11px;
  font-weight: 500;
  color: var(--ll-text-secondary);
  white-space: nowrap;
  cursor: pointer;
}

.ll-switch {
  position: relative;
  display: inline-flex;
  align-items: center;
  width: 28px;
  height: 16px;
  padding: 2px;
  border: none;
  border-radius: 999px;
  background: var(--ll-border-strong);
  cursor: pointer;
  transition: background 160ms ease;
}

.ll-switch[aria-checked="true"] {
  background: var(--ll-brand);
}

.ll-switch-thumb {
  width: 12px;
  height: 12px;
  border-radius: 999px;
  background: var(--dsw-alias-switch-thumb, #ffffff);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
  transition: transform 160ms ease;
}

.ll-switch[aria-checked="true"] .ll-switch-thumb {
  transform: translateX(12px);
}

/* ---------------------------------------------------------------------------
   Main Panel Scrollable Upper/Lower Split
   --------------------------------------------------------------------------- */
.ll-workspace {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.ll-upper {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 7px;
  padding: 8px 10px 7px;
  border-bottom: 1px solid var(--ll-border);
  background: var(--ll-bg-surface);
}

.ll-mode-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.ll-segmented {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 8px;
  border: 1px solid var(--ll-border);
  background: var(--ll-bg-card);
}

.ll-seg-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--ll-text-tertiary);
  font-family: inherit;
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition: background 140ms ease, color 140ms ease;
}

.ll-seg-btn:hover {
  color: var(--ll-text-primary);
}

.ll-seg-btn.is-active {
  background: var(--ll-bg-surface);
  color: var(--ll-text-primary);
  box-shadow: var(--ll-shadow-sm);
}

.ll-session-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid var(--ll-border-subtle);
  background: var(--ll-bg-card);
  color: var(--ll-text-secondary);
  font-family: var(--ll-font-mono);
  font-size: 10.5px;
  max-width: 160px;
  min-width: 0;
  flex-shrink: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ll-session-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--ll-success);
}

.ll-session-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.labLiveRoot.is-resizing-height,
.labLiveRoot.is-resizing-height * {
  cursor: ns-resize !important;
  user-select: none !important;
}

.labLiveRoot.is-resizing-split,
.labLiveRoot.is-resizing-split * {
  cursor: col-resize !important;
  user-select: none !important;
}

/* ---------------------------------------------------------------------------
   Visual Stage (3D Digital Twin + Nano Banana 3 PiP / Split)
   --------------------------------------------------------------------------- */
.ll-stage-wrap {
  position: relative;
  flex: none;
  width: 100%;
  height: var(--ll-stage-h, 40cqh);
  min-height: 180px;
  max-height: 60cqh;
  border-radius: 10px;
  border: 1px solid var(--ll-border);
  background: var(--ll-canvas-bg);
  overflow: hidden;
}

.ll-stage-wrap.is-split {
  display: flex;
  flex-direction: row;
  align-items: stretch;
  gap: 0;
  padding: 0;
  border: none;
  background: transparent;
  height: var(--ll-stage-h, 40cqh);
  min-height: 180px;
  max-height: 60cqh;
}

.ll-stage-cell {
  position: relative;
  min-width: 0;
  min-height: 0;
  height: 100%;
  border-radius: 10px;
  border: 1px solid var(--ll-border);
  background: var(--ll-canvas-bg);
  overflow: hidden;
}

.ll-stage-cell-left {
  flex: 0 0 calc(var(--ll-split-left, 57%) - 4px);
}

.ll-stage-cell-right {
  flex: 1 1 0;
}

.ll-split-divider {
  position: relative;
  flex: none;
  width: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: col-resize;
  touch-action: none;
  user-select: none;
  outline: none;
}

.ll-split-grip {
  width: 3px;
  height: 30px;
  border-radius: 999px;
  background: var(--ll-border);
  transition: background 140ms ease, height 140ms ease, width 140ms ease;
}

.ll-split-divider:hover .ll-split-grip,
.ll-split-divider:focus-visible .ll-split-grip,
.ll-split-divider.is-dragging .ll-split-grip {
  width: 4px;
  height: 44px;
  background: var(--ll-brand);
}

.ll-stage-resizer {
  position: relative;
  flex: none;
  width: 100%;
  height: 10px;
  margin: -3px 0 -2px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: ns-resize;
  touch-action: none;
  user-select: none;
  outline: none;
}

.ll-stage-resizer-grip {
  width: 40px;
  height: 3px;
  border-radius: 999px;
  background: var(--ll-border);
  transition: background 140ms ease, width 140ms ease, height 140ms ease;
}

.ll-stage-resizer:hover .ll-stage-resizer-grip,
.ll-stage-resizer:focus-visible .ll-stage-resizer-grip,
.ll-stage-resizer.is-dragging .ll-stage-resizer-grip {
  width: 64px;
  height: 4px;
  background: var(--ll-brand);
}

.ll-stage-resizer-badge {
  position: absolute;
  right: 4px;
  top: 50%;
  transform: translateY(-50%);
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--ll-brand);
  color: #ffffff;
  font-family: var(--ll-font-mono);
  font-size: 10px;
  font-weight: 600;
  line-height: 1.3;
  pointer-events: none;
}

@container lab-live-panel (max-width: 540px) {
  .ll-stage-wrap {
    height: var(--ll-stage-h, 40cqh);
    min-height: 180px;
    max-height: 60cqh;
  }

  .ll-stage-wrap.is-split {
    display: grid;
    grid-template-columns: 1fr;
    grid-template-rows: 1fr 1fr;
    gap: 6px;
    height: var(--ll-stage-h, 40cqh);
    min-height: 240px;
    max-height: 60cqh;
  }

  .ll-split-divider {
    display: none;
  }

  .ll-stage-cell-left,
  .ll-stage-cell-right {
    flex: unset;
  }
}

/* ---------------------------------------------------------------------------
   Three.js 3D Scene Canvas & Floating Glassmorphic HUD
   --------------------------------------------------------------------------- */
.ll-3d-root {
  container-type: inline-size;
  container-name: lab-3d-stage;
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 190px;
  background: var(--ll-canvas-bg);
  overflow: hidden;
  user-select: none;
  touch-action: none;
}

.ll-3d-canvas-host {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  cursor: grab;
}

.ll-3d-canvas-host:active {
  cursor: grabbing;
}

.ll-3d-hud-top {
  position: absolute;
  top: 8px;
  left: 8px;
  right: 8px;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 6px;
  pointer-events: none;
  z-index: 4;
}

.ll-hud-pill-row {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  align-items: center;
}

.ll-hud-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 7px;
  border-radius: 6px;
  border: 1px solid var(--ll-hud-border);
  background: var(--ll-hud-bg);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  color: var(--ll-hud-fg);
  font-family: var(--ll-font-mono);
  font-size: 10px;
  line-height: 1.25;
  white-space: nowrap;
}

.ll-hud-badge-label {
  color: var(--ll-hud-muted);
  font-family: var(--ll-font-sans);
  font-weight: 500;
}

.ll-hud-badge.is-alert {
  border-color: rgba(239, 68, 68, 0.55);
  color: #fca5a5;
  background: rgba(127, 29, 29, 0.72);
}

.ll-3d-hud-bottom {
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: 8px;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 6px;
  pointer-events: none;
  z-index: 4;
}

.ll-cam-presets {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  pointer-events: auto;
}

.ll-cam-pill {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 7px;
  border-radius: 6px;
  border: 1px solid var(--ll-hud-border);
  background: var(--ll-hud-bg);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  color: var(--ll-hud-muted);
  font-family: var(--ll-font-sans);
  font-size: 10.5px;
  font-weight: 500;
  cursor: pointer;
  transition: border-color 140ms ease, color 140ms ease, background 140ms ease;
}

.ll-cam-pill:hover,
.ll-cam-pill.is-active {
  color: var(--ll-hud-fg);
  border-color: color-mix(in srgb, var(--ll-cyan) 65%, transparent);
  background: color-mix(in srgb, var(--ll-hud-bg) 82%, var(--ll-cyan) 18%);
}

.ll-conduit-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 7px;
  border-radius: 6px;
  border: 1px solid color-mix(in srgb, var(--ll-cyan) 38%, transparent);
  background: var(--ll-hud-bg);
  backdrop-filter: blur(8px);
  color: var(--ll-cyan);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.02em;
  white-space: nowrap;
}

@container lab-3d-stage (max-width: 390px) {
  .ll-3d-hud-top {
    top: 6px;
    left: 6px;
    right: 6px;
  }

  .ll-3d-hud-bottom {
    left: 6px;
    right: 6px;
    bottom: 6px;
    gap: 4px;
  }

  .ll-hud-badge {
    padding: 2px 5px;
    font-size: 9.5px;
  }

  .ll-cam-presets {
    gap: 3px;
  }

  .ll-cam-pill {
    height: 20px;
    padding: 0 5px;
    font-size: 9.5px;
  }

  .ll-conduit-tag {
    display: none;
  }
}

.ll-3d-fallback {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  height: 100%;
  padding: 16px;
  text-align: center;
  color: var(--ll-text-secondary);
  background: var(--ll-bg-card);
}

/* Floating Banana 3 PiP overlay inside 3D stage */
.ll-pip-card {
  position: absolute;
  right: 8px;
  bottom: 36px;
  width: 138px;
  border-radius: 8px;
  border: 1px solid var(--ll-hud-border);
  background: var(--ll-hud-bg);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  overflow: hidden;
  box-shadow: var(--ll-shadow-lg);
  cursor: pointer;
  z-index: 6;
  transition: transform 150ms ease, border-color 150ms ease;
}

.ll-pip-card:hover {
  transform: translateY(-2px);
  border-color: color-mix(in srgb, var(--ll-cyan) 70%, transparent);
}

.ll-pip-img {
  display: block;
  width: 100%;
  height: 76px;
  object-fit: cover;
  background: #090f1c;
}

.ll-pip-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  padding: 4px 6px;
  font-size: 9.5px;
  color: var(--ll-hud-fg);
}

.ll-pip-tag {
  font-weight: 600;
  color: var(--ll-cyan);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@container lab-live-panel (max-width: 390px) {
  .ll-pip-card {
    width: 112px;
    bottom: 34px;
  }

  .ll-pip-img {
    height: 62px;
  }
}

/* ---------------------------------------------------------------------------
   Nano Banana 3 Camera Feed View
   --------------------------------------------------------------------------- */
.ll-banana-root {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  background: var(--ll-bg-card);
  color: var(--ll-text-primary);
}

.ll-banana-viewport {
  position: relative;
  flex: 1 1 auto;
  min-height: 120px;
  background: #070c16;
  overflow: hidden;
}

.ll-banana-img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.ll-banana-reticle {
  position: absolute;
  inset: 8px;
  pointer-events: none;
  border: 1px solid rgba(34, 211, 238, 0.2);
  border-radius: 6px;
}

.ll-banana-top-bar {
  position: absolute;
  top: 7px;
  left: 7px;
  right: 7px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  pointer-events: none;
}

.ll-banana-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 5px;
  background: rgba(7, 12, 22, 0.78);
  border: 1px solid rgba(148, 163, 184, 0.28);
  color: #f8fafc;
  font-family: var(--ll-font-mono);
  font-size: 10px;
  font-weight: 600;
  backdrop-filter: blur(6px);
}

.ll-banana-pill.is-live {
  border-color: rgba(167, 139, 250, 0.6);
  color: #ddd6fe;
}

.ll-banana-caption-bar {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 18px 9px 6px;
  background: linear-gradient(180deg, rgba(7, 12, 22, 0) 0%, rgba(7, 12, 22, 0.88) 72%);
  color: #f1f5f9;
  font-size: 11px;
  line-height: 1.3;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 8px;
}

.ll-banana-footer {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 5px;
  padding: 6px 8px;
  border-top: 1px solid var(--ll-border);
  background: var(--ll-bg-elevated);
}

.ll-banana-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 5px;
  flex-wrap: wrap;
}

.ll-banana-strip {
  display: flex;
  gap: 5px;
  overflow-x: auto;
  padding-bottom: 2px;
  scrollbar-width: thin;
}

.ll-banana-thumb {
  position: relative;
  flex: none;
  width: 58px;
  height: 34px;
  padding: 0;
  border-radius: 5px;
  border: 1.5px solid var(--ll-border);
  background: #090f1c;
  overflow: hidden;
  cursor: pointer;
  transition: border-color 140ms ease, transform 120ms ease;
}

.ll-banana-thumb:hover {
  border-color: var(--ll-cyan);
}

.ll-banana-thumb.is-active {
  border-color: var(--ll-brand);
  box-shadow: 0 0 0 1px var(--ll-brand);
}

.ll-banana-thumb img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

/* ---------------------------------------------------------------------------
   Real-Time Telemetry Strip + Sparkline
   --------------------------------------------------------------------------- */
.ll-telemetry-grid {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 5px;
}

@container lab-live-panel (max-width: 500px) {
  .ll-telemetry-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

.ll-metric-card {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 5px 7px;
  border-radius: 7px;
  border: 1px solid var(--ll-border-subtle);
  background: var(--ll-bg-card);
  min-width: 0;
  overflow: hidden;
}

.ll-metric-card.is-warn {
  border-color: color-mix(in srgb, var(--ll-warn) 45%, transparent);
  background: var(--ll-warn-soft);
}

.ll-metric-card.is-danger {
  border-color: color-mix(in srgb, var(--ll-error) 50%, transparent);
  background: var(--ll-error-soft);
}

.ll-metric-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  font-size: 10px;
  color: var(--ll-text-tertiary);
  white-space: nowrap;
  min-width: 0;
  overflow: hidden;
}

.ll-metric-delta {
  font-family: var(--ll-font-mono);
  font-size: 9.5px;
  color: var(--ll-text-tertiary);
  flex: none;
}

.ll-sparkline-wrap {
  width: 100%;
  max-width: 100%;
  height: 14px;
  overflow: hidden;
  margin-top: 1px;
}

.ll-sparkline-svg {
  display: block;
  width: 100%;
  max-width: 100%;
  height: 14px;
}

.ll-metric-val {
  font-family: var(--ll-font-mono);
  font-size: 12px;
  font-weight: 600;
  color: var(--ll-text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ll-metric-sub {
  font-family: var(--ll-font-mono);
  font-size: 9.5px;
  color: var(--ll-text-tertiary);
  white-space: nowrap;
}

/* ---------------------------------------------------------------------------
   Interactive Anomaly & Agent Closed-Loop Bar
   --------------------------------------------------------------------------- */
.ll-anomaly-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
}

.ll-alert-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 9px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--ll-error) 42%, transparent);
  background: var(--ll-error-soft);
  color: var(--ll-text-primary);
  font-size: 11px;
}

.ll-alert-banner.is-warning {
  border-color: color-mix(in srgb, var(--ll-warn) 45%, transparent);
  background: var(--ll-warn-soft);
}

.ll-alert-text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.ll-alert-title {
  font-weight: 600;
  color: var(--ll-text-primary);
}

.ll-alert-msg {
  font-size: 10.5px;
  color: var(--ll-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ---------------------------------------------------------------------------
   Real-World JSON Stream Inspector (Lower Pane)
   --------------------------------------------------------------------------- */
.ll-stream-root {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--ll-bg-surface);
}

.ll-stream-header {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 6px;
  padding: 7px 10px 6px;
  border-bottom: 1px solid var(--ll-border-subtle);
  background: var(--ll-bg-elevated);
}

.ll-stream-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
}

.ll-stream-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--ll-text-primary);
}

.ll-mono-pill {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 6px;
  border-radius: 5px;
  border: 1px solid var(--ll-border-subtle);
  background: var(--ll-bg-card);
  color: var(--ll-text-secondary);
  font-family: var(--ll-font-mono);
  font-size: 10px;
}

.ll-stream-controls {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
}

.ll-filter-pills {
  display: flex;
  align-items: center;
  gap: 4px;
  overflow-x: auto;
  scrollbar-width: none;
  flex: 1 1 auto;
  min-width: 0;
}

.ll-filter-pills::-webkit-scrollbar {
  display: none;
}

.ll-filter-pill {
  flex: none;
  height: 22px;
  padding: 0 7px;
  border-radius: 999px;
  border: 1px solid var(--ll-border);
  background: transparent;
  color: var(--ll-text-tertiary);
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}

.ll-filter-pill:hover {
  color: var(--ll-text-primary);
  background: var(--ll-bg-hover);
}

.ll-filter-pill.is-active {
  border-color: color-mix(in srgb, var(--ll-brand) 48%, transparent);
  background: var(--ll-brand-soft);
  color: var(--ll-brand);
}

.ll-search-input {
  height: 24px;
  width: 132px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid var(--ll-border);
  background: var(--ll-bg-surface);
  color: var(--ll-text-primary);
  font-family: inherit;
  font-size: 11px;
  outline: none;
}

.ll-search-input:focus {
  border-color: var(--ll-brand);
}

.ll-stream-list {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 4px 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.ll-event-item {
  flex: none;
  flex-shrink: 0;
  border-radius: 7px;
  border: 1px solid var(--ll-border-subtle);
  background: var(--ll-bg-card);
  overflow: hidden;
  transition: border-color 120ms ease;
}

.ll-event-item.is-selected {
  border-color: color-mix(in srgb, var(--ll-brand) 52%, transparent);
}

.ll-event-item.is-warning {
  border-left: 2.5px solid var(--ll-warn);
}

.ll-event-item.is-critical {
  border-left: 2.5px solid var(--ll-error);
}

.ll-event-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 5px 8px;
  border: none;
  background: transparent;
  color: inherit;
  font-family: inherit;
  font-size: 11px;
  text-align: left;
  cursor: pointer;
}

.ll-event-row:hover {
  background: var(--ll-bg-hover);
}

.ll-event-seq {
  flex: none;
  font-family: var(--ll-font-mono);
  font-size: 10px;
  color: var(--ll-text-tertiary);
  min-width: 28px;
}

.ll-event-ts {
  flex: none;
  font-family: var(--ll-font-mono);
  font-size: 10px;
  color: var(--ll-text-tertiary);
}

.ll-sev-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--ll-cyan);
}

.ll-sev-dot.is-warning {
  background: var(--ll-warn);
}

.ll-sev-dot.is-critical {
  background: var(--ll-error);
}

.ll-device-tag {
  flex: none;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--ll-bg-elevated);
  border: 1px solid var(--ll-border-subtle);
  font-family: var(--ll-font-mono);
  font-size: 9.5px;
  color: var(--ll-text-secondary);
  max-width: 96px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ll-event-summary {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ll-text-primary);
}

.ll-dispatch-pill {
  flex: none;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 9.5px;
  font-weight: 600;
  white-space: nowrap;
  background: var(--ll-bg-elevated);
  color: var(--ll-text-tertiary);
  border: 1px solid var(--ll-border-subtle);
}

.ll-dispatch-pill.is-woken {
  background: var(--ll-brand-soft);
  color: var(--ll-brand);
  border-color: color-mix(in srgb, var(--ll-brand) 42%, transparent);
}

.ll-dispatch-pill.is-injected {
  background: var(--ll-success-soft);
  color: var(--ll-success);
  border-color: color-mix(in srgb, var(--ll-success) 38%, transparent);
}

.ll-dispatch-pill.is-cooldown {
  background: var(--ll-warn-soft);
  color: var(--ll-warn-label);
}

.ll-dispatch-pill.is-failed {
  background: var(--ll-error-soft);
  color: var(--ll-error);
}

.ll-event-detail {
  border-top: 1px solid var(--ll-border-subtle);
  padding: 7px 8px;
  background: var(--ll-bg-code);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ll-event-detail-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
}

.ll-json-pre {
  margin: 0;
  padding: 7px 8px;
  border-radius: 6px;
  border: 1px solid var(--ll-border-subtle);
  background: var(--ll-bg-base);
  font-family: var(--ll-font-mono);
  font-size: 10.5px;
  line-height: 1.45;
  overflow-x: auto;
  max-height: 220px;
  overflow-y: auto;
  white-space: pre;
  color: var(--ll-json-punct);
}

.ll-json-key { color: var(--ll-json-prop); }
.ll-json-str { color: var(--ll-json-str); }
.ll-json-num { color: var(--ll-json-num); }
.ll-json-kw  { color: var(--ll-json-kw); }

/* ---------------------------------------------------------------------------
   Settings Modal (Escape to close)
   --------------------------------------------------------------------------- */
.ll-modal-backdrop {
  position: absolute;
  inset: 0;
  z-index: 40;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 14px;
  background: var(--ll-mask);
  backdrop-filter: blur(4px);
}

.ll-modal {
  width: 100%;
  max-width: 390px;
  border-radius: 12px;
  border: 1px solid var(--ll-border-strong);
  background: var(--ll-bg-surface);
  color: var(--ll-text-primary);
  box-shadow: var(--ll-shadow-lg);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.ll-modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  border-bottom: 1px solid var(--ll-border);
  background: var(--ll-bg-elevated);
  font-weight: 600;
  font-size: 12.5px;
}

.ll-modal-body {
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ll-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ll-field-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  font-weight: 500;
  color: var(--ll-text-secondary);
}

.ll-input {
  height: 30px;
  width: 100%;
  padding: 0 9px;
  border-radius: 7px;
  border: 1px solid var(--ll-border);
  background: var(--ll-bg-base);
  color: var(--ll-text-primary);
  font-family: var(--ll-font-mono);
  font-size: 11.5px;
  outline: none;
}

.ll-input:focus {
  border-color: var(--ll-brand);
}

.ll-modal-foot {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  padding: 9px 12px;
  border-top: 1px solid var(--ll-border);
  background: var(--ll-bg-elevated);
}

/* ---------------------------------------------------------------------------
   LauncherPage (Main Slot Linked Menu Entry)
   --------------------------------------------------------------------------- */
.ll-launcher-page {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  padding: 24px;
  background: var(--ll-bg-base);
  color: var(--ll-text-primary);
}

.ll-launcher-card {
  width: 100%;
  max-width: 480px;
  border-radius: 16px;
  border: 1px solid var(--ll-border);
  background: var(--ll-bg-surface);
  box-shadow: var(--ll-shadow-lg);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.ll-launcher-hero {
  position: relative;
  height: 176px;
  background: #08111f;
  overflow: hidden;
}

.ll-launcher-hero img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  opacity: 0.88;
}

.ll-launcher-hero-overlay {
  position: absolute;
  inset: 0;
  padding: 14px 16px;
  background: linear-gradient(180deg, rgba(7, 13, 24, 0.25) 0%, rgba(7, 13, 24, 0.86) 100%);
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  gap: 4px;
  color: #f8fafc;
}

.ll-launcher-body {
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.ll-launcher-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: #f8fafc;
}

.ll-launcher-desc {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--ll-text-secondary);
}

/* ---------------------------------------------------------------------------
   Global Alert Overlay (shell.overlay, non-blocking bottom-left anchor)
   --------------------------------------------------------------------------- */
.labLiveOverlayHost {
  position: fixed;
  left: 24px;
  bottom: 24px;
  z-index: 9000;
  pointer-events: none;
  display: flex;
  flex-direction: column-reverse;
  gap: 8px;
  width: 340px;
  max-width: calc(100vw - 48px);
}

.ll-toast-card {
  pointer-events: auto;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 11px;
  border-radius: 12px;
  border: 1px solid rgba(148, 163, 184, 0.28);
  background: var(--ll-toast-bg);
  color: var(--ll-toast-fg);
  box-shadow: var(--ll-shadow-lg);
  animation: llToastIn 200ms cubic-bezier(0.16, 1, 0.3, 1);
}

.ll-toast-card.is-critical {
  border-color: rgba(248, 113, 113, 0.62);
}

.ll-toast-card.is-warning {
  border-color: rgba(251, 191, 36, 0.56);
}

@keyframes llToastIn {
  from {
    opacity: 0;
    transform: translateY(10px) scale(0.98);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

.ll-toast-thumb {
  flex: none;
  width: 62px;
  height: 46px;
  border-radius: 7px;
  object-fit: cover;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: #0b1120;
}

.ll-toast-body {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ll-toast-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.ll-toast-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  background: rgba(56, 189, 248, 0.2);
  color: #7dd3fc;
}

.ll-toast-badge.is-critical {
  background: rgba(248, 113, 113, 0.24);
  color: #fecaca;
}

.ll-toast-summary {
  font-size: 12px;
  line-height: 1.38;
  color: var(--ll-toast-fg);
  word-break: break-word;
}

.ll-toast-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 2px;
}

.ll-toast-btn {
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: rgba(255, 255, 255, 0.1);
  color: var(--ll-toast-fg);
  font-family: inherit;
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
}

.ll-toast-btn:hover {
  background: rgba(255, 255, 255, 0.18);
}

.ll-toast-btn.is-primary {
  border-color: transparent;
  background: var(--dsw-alias-toast-action, #38bdf8);
  color: #082f49;
  font-weight: 600;
}

.ll-toast-close {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: rgba(248, 250, 252, 0.72);
  cursor: pointer;
}

.ll-toast-close:hover {
  background: rgba(255, 255, 255, 0.12);
  color: #ffffff;
}
`

let injected = false

/** Idempotently inject the plugin stylesheet once into document.head. */
export function ensureLabLiveStyles(): void {
  if (typeof document === 'undefined') return
  if (injected && document.getElementById(STYLE_ID) !== null) return
  let el = document.getElementById(STYLE_ID) as HTMLStyleElement | null
  if (el === null) {
    el = document.createElement('style')
    el.id = STYLE_ID
    el.setAttribute('data-transo-lab-live', '1')
    el.textContent = CSS_TEXT
    document.head.appendChild(el)
  }
  injected = true
}
