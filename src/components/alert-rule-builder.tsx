"use client";

/**
 * AlertRuleBuilder
 *
 * Visual editor for creating custom multi-condition alert rules.
 * Features:
 *   - Add / remove condition blocks
 *   - AND / OR toggle
 *   - Metric selector, operator selector, threshold slider/input, lookback select
 *   - NOT toggle per condition
 *   - One-click rule templates ("quality guardian", "momentum tracker", "tool consistency")
 *   - Submit to POST /api/alerts/rules/create
 */

import React, { useState, useCallback } from "react";
import {
  VALID_METRICS,
  VALID_OPERATORS,
  VALID_LOOKBACKS,
  VALID_CHANNELS,
  RULE_TEMPLATES,
  MAX_CONDITIONS_PER_RULE,
  type RuleCondition,
  type RuleMetric,
  type ConditionOperator,
  type LookbackWindow,
  type RuleLogic,
  type NotificationChannel,
} from "@/lib/alerts/rule-engine";

// ---------------------------------------------------------------------------
// Local types
// ---------------------------------------------------------------------------

interface RuleBuilderState {
  name: string;
  rule_logic: RuleLogic;
  conditions: RuleCondition[];
  notification_channel: NotificationChannel;
  enabled: boolean;
}

interface AlertRuleBuilderProps {
  /** Called with the newly created rule_id on success */
  onCreated?: (ruleId: string) => void;
  /** Bearer token for the authenticated user */
  accessToken?: string;
  className?: string;
}

// ---------------------------------------------------------------------------
// Display helpers
// ---------------------------------------------------------------------------

const METRIC_LABELS: Record<RuleMetric, string> = {
  specificity: "Specificity",
  contextEngineering: "Context Engineering",
  taskDecomposition: "Task Decomposition",
  iterationQuality: "Iteration Quality",
  tokenEfficiency: "Token Efficiency",
  outputSpecification: "Output Specification",
  overall: "Overall Score",
  tokenCount: "Token Count",
};

const OPERATOR_LABELS: Record<ConditionOperator, string> = {
  "<": "less than",
  "<=": "at most",
  ">": "greater than",
  ">=": "at least",
  drop_gt: "drops more than",
};

const LOOKBACK_LABELS: Record<LookbackWindow, string> = {
  "1d": "1 day",
  "7d": "7 days",
  "30d": "30 days",
};

const CHANNEL_LABELS: Record<NotificationChannel, string> = {
  "in-app": "In-app notification",
  email: "Email",
  both: "Both",
};

function defaultCondition(): RuleCondition {
  return {
    metric: "overall",
    operator: "<",
    value: 60,
    negate: false,
  };
}

// ---------------------------------------------------------------------------
// ConditionBlock — a single row in the builder
// ---------------------------------------------------------------------------

interface ConditionBlockProps {
  condition: RuleCondition;
  index: number;
  isOnly: boolean;
  onChange: (index: number, updated: RuleCondition) => void;
  onRemove: (index: number) => void;
}

function ConditionBlock({
  condition,
  index,
  isOnly,
  onChange,
  onRemove,
}: ConditionBlockProps) {
  const needsLookback = condition.operator === "drop_gt";

  function update(patch: Partial<RuleCondition>) {
    onChange(index, { ...condition, ...patch });
  }

  return (
    <div
      style={{
        border: "1px solid #e5e7eb",
        borderRadius: 8,
        padding: "12px 16px",
        marginBottom: 8,
        background: condition.negate ? "#fef9f9" : "#f9fafb",
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      {/* Row 1: metric + operator + value */}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        {/* Metric */}
        <select
          aria-label={`Metric for condition ${index + 1}`}
          value={condition.metric}
          onChange={(e) => update({ metric: e.target.value as RuleMetric })}
          style={selectStyle}
        >
          {VALID_METRICS.map((m) => (
            <option key={m} value={m}>
              {METRIC_LABELS[m]}
            </option>
          ))}
        </select>

        {/* Operator */}
        <select
          aria-label={`Operator for condition ${index + 1}`}
          value={condition.operator}
          onChange={(e) => {
            const op = e.target.value as ConditionOperator;
            const patch: Partial<RuleCondition> = { operator: op };
            if (op !== "drop_gt") patch.lookback = undefined;
            else if (!condition.lookback) patch.lookback = "1d";
            update(patch);
          }}
          style={selectStyle}
        >
          {VALID_OPERATORS.map((op) => (
            <option key={op} value={op}>
              {OPERATOR_LABELS[op]}
            </option>
          ))}
        </select>

        {/* Value */}
        <input
          type="number"
          aria-label={`Threshold value for condition ${index + 1}`}
          min={0}
          max={10000}
          value={condition.value}
          onChange={(e) => update({ value: Number(e.target.value) })}
          style={{ ...inputStyle, width: 80 }}
        />

        {/* Slider for 0-100 range metrics */}
        {condition.metric !== "tokenCount" && (
          <input
            type="range"
            min={0}
            max={100}
            value={Math.min(condition.value, 100)}
            aria-label={`Threshold slider for condition ${index + 1}`}
            onChange={(e) => update({ value: Number(e.target.value) })}
            style={{ flex: 1, minWidth: 80 }}
          />
        )}
      </div>

      {/* Row 2: lookback (only for drop_gt) */}
      {needsLookback && (
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <span style={{ fontSize: 13, color: "#6b7280" }}>over the past</span>
          <select
            aria-label={`Lookback window for condition ${index + 1}`}
            value={condition.lookback ?? "1d"}
            onChange={(e) => update({ lookback: e.target.value as LookbackWindow })}
            style={selectStyle}
          >
            {VALID_LOOKBACKS.map((w) => (
              <option key={w} value={w}>
                {LOOKBACK_LABELS[w]}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Row 3: NOT toggle + remove button */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={!!condition.negate}
            onChange={(e) => update({ negate: e.target.checked })}
            aria-label={`Negate condition ${index + 1}`}
          />
          NOT (invert)
        </label>

        {!isOnly && (
          <button
            type="button"
            onClick={() => onRemove(index)}
            aria-label={`Remove condition ${index + 1}`}
            style={removeBtnStyle}
          >
            Remove
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// AlertRuleBuilder — main component
// ---------------------------------------------------------------------------

export function AlertRuleBuilder({
  onCreated,
  accessToken,
  className,
}: AlertRuleBuilderProps) {
  const [state, setState] = useState<RuleBuilderState>({
    name: "",
    rule_logic: "AND",
    conditions: [defaultCondition()],
    notification_channel: "in-app",
    enabled: true,
  });

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  // --- Condition management ---

  const addCondition = useCallback(() => {
    if (state.conditions.length >= MAX_CONDITIONS_PER_RULE) return;
    setState((s) => ({ ...s, conditions: [...s.conditions, defaultCondition()] }));
  }, [state.conditions.length]);

  const removeCondition = useCallback((index: number) => {
    setState((s) => ({
      ...s,
      conditions: s.conditions.filter((_, i) => i !== index),
    }));
  }, []);

  const updateCondition = useCallback((index: number, updated: RuleCondition) => {
    setState((s) => {
      const conditions = [...s.conditions];
      conditions[index] = updated;
      return { ...s, conditions };
    });
  }, []);

  // --- Template fork ---

  const applyTemplate = useCallback((templateId: string) => {
    const tmpl = RULE_TEMPLATES.find((t) => t.template_id === templateId);
    if (!tmpl) return;
    setState({
      name: tmpl.rule.name ?? "",
      rule_logic: tmpl.rule.rule_logic ?? "AND",
      conditions: tmpl.rule.conditions.map((c) => ({ ...c })),
      notification_channel: tmpl.rule.notification_channel ?? "in-app",
      enabled: tmpl.rule.enabled ?? true,
    });
    setError(null);
    setSuccess(false);
  }, []);

  // --- Submit ---

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setError(null);
      setSuccess(false);
      setSubmitting(true);

      try {
        const res = await fetch("/api/alerts/rules/create", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
          },
          body: JSON.stringify(state),
        });

        const data = (await res.json()) as {
          rule?: { rule_id: string };
          error?: string;
          details?: string[];
          reason?: string;
        };

        if (!res.ok) {
          const msg =
            data.reason ??
            (data.details ? data.details.join("; ") : data.error) ??
            "Unknown error";
          setError(msg);
        } else {
          setSuccess(true);
          if (data.rule?.rule_id) onCreated?.(data.rule.rule_id);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Network error");
      } finally {
        setSubmitting(false);
      }
    },
    [state, accessToken, onCreated]
  );

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <div className={className} style={{ maxWidth: 680, fontFamily: "inherit" }}>
      {/* Template picker */}
      <section style={{ marginBottom: 24 }}>
        <h3 style={sectionHeadingStyle}>Start from a template</h3>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {RULE_TEMPLATES.map((tmpl) => (
            <button
              key={tmpl.template_id}
              type="button"
              aria-label={`Use template: ${tmpl.label}`}
              title={tmpl.description}
              onClick={() => applyTemplate(tmpl.template_id)}
              style={templateBtnStyle}
            >
              {tmpl.label}
            </button>
          ))}
        </div>
      </section>

      <form onSubmit={handleSubmit}>
        {/* Rule name */}
        <div style={{ marginBottom: 16 }}>
          <label style={labelStyle} htmlFor="rule-name">
            Rule name
          </label>
          <input
            id="rule-name"
            type="text"
            placeholder="My custom rule"
            maxLength={200}
            value={state.name}
            onChange={(e) => setState((s) => ({ ...s, name: e.target.value }))}
            style={{ ...inputStyle, width: "100%", boxSizing: "border-box" }}
          />
        </div>

        {/* Logic toggle */}
        <div style={{ marginBottom: 16, display: "flex", alignItems: "center", gap: 12 }}>
          <span style={labelStyle}>Combine conditions with</span>
          {(["AND", "OR"] as RuleLogic[]).map((logic) => (
            <button
              key={logic}
              type="button"
              aria-pressed={state.rule_logic === logic}
              onClick={() => setState((s) => ({ ...s, rule_logic: logic }))}
              style={{
                ...logicBtnStyle,
                background: state.rule_logic === logic ? "#2563eb" : "#f3f4f6",
                color: state.rule_logic === logic ? "#fff" : "#374151",
              }}
            >
              {logic}
            </button>
          ))}
        </div>

        {/* Condition blocks */}
        <div style={{ marginBottom: 16 }}>
          <h3 style={sectionHeadingStyle}>Conditions</h3>
          {state.conditions.map((cond, i) => (
            <React.Fragment key={i}>
              {i > 0 && (
                <div style={{ textAlign: "center", fontSize: 12, color: "#9ca3af", margin: "4px 0" }}>
                  {state.rule_logic}
                </div>
              )}
              <ConditionBlock
                condition={cond}
                index={i}
                isOnly={state.conditions.length === 1}
                onChange={updateCondition}
                onRemove={removeCondition}
              />
            </React.Fragment>
          ))}

          {state.conditions.length < MAX_CONDITIONS_PER_RULE && (
            <button
              type="button"
              onClick={addCondition}
              style={addBtnStyle}
              aria-label="Add condition"
            >
              + Add condition
            </button>
          )}
        </div>

        {/* Notification channel */}
        <div style={{ marginBottom: 16 }}>
          <label style={labelStyle} htmlFor="rule-channel">
            Notification channel
          </label>
          <select
            id="rule-channel"
            value={state.notification_channel}
            onChange={(e) =>
              setState((s) => ({
                ...s,
                notification_channel: e.target.value as NotificationChannel,
              }))
            }
            style={selectStyle}
          >
            {VALID_CHANNELS.map((ch) => (
              <option key={ch} value={ch}>
                {CHANNEL_LABELS[ch]}
              </option>
            ))}
          </select>
        </div>

        {/* Enabled toggle */}
        <div style={{ marginBottom: 20 }}>
          <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={state.enabled}
              onChange={(e) => setState((s) => ({ ...s, enabled: e.target.checked }))}
              aria-label="Enable rule"
            />
            <span style={{ fontSize: 14 }}>Enable rule immediately</span>
          </label>
        </div>

        {/* Error / success feedback */}
        {error && (
          <div
            role="alert"
            style={{
              marginBottom: 12,
              padding: "10px 14px",
              borderRadius: 6,
              background: "#fef2f2",
              color: "#b91c1c",
              fontSize: 14,
            }}
          >
            {error}
          </div>
        )}
        {success && (
          <div
            role="status"
            style={{
              marginBottom: 12,
              padding: "10px 14px",
              borderRadius: 6,
              background: "#f0fdf4",
              color: "#15803d",
              fontSize: 14,
            }}
          >
            Rule created successfully.
          </div>
        )}

        {/* Submit */}
        <button
          type="submit"
          disabled={submitting}
          style={{
            ...submitBtnStyle,
            opacity: submitting ? 0.6 : 1,
            cursor: submitting ? "not-allowed" : "pointer",
          }}
        >
          {submitting ? "Saving..." : "Create rule"}
        </button>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Inline styles (avoids Tailwind dependency for portability)
// ---------------------------------------------------------------------------

const selectStyle: React.CSSProperties = {
  padding: "6px 10px",
  borderRadius: 6,
  border: "1px solid #d1d5db",
  fontSize: 13,
  background: "#fff",
};

const inputStyle: React.CSSProperties = {
  padding: "6px 10px",
  borderRadius: 6,
  border: "1px solid #d1d5db",
  fontSize: 13,
};

const labelStyle: React.CSSProperties = {
  display: "block",
  fontSize: 13,
  fontWeight: 500,
  color: "#374151",
  marginBottom: 4,
};

const sectionHeadingStyle: React.CSSProperties = {
  fontSize: 14,
  fontWeight: 600,
  color: "#111827",
  marginBottom: 8,
  marginTop: 0,
};

const templateBtnStyle: React.CSSProperties = {
  padding: "6px 14px",
  borderRadius: 20,
  border: "1px solid #d1d5db",
  background: "#f9fafb",
  fontSize: 13,
  cursor: "pointer",
};

const logicBtnStyle: React.CSSProperties = {
  padding: "6px 20px",
  borderRadius: 6,
  border: "1px solid #d1d5db",
  fontSize: 13,
  fontWeight: 600,
  cursor: "pointer",
};

const removeBtnStyle: React.CSSProperties = {
  padding: "4px 10px",
  borderRadius: 6,
  border: "1px solid #fca5a5",
  background: "#fff",
  color: "#dc2626",
  fontSize: 12,
  cursor: "pointer",
};

const addBtnStyle: React.CSSProperties = {
  padding: "8px 16px",
  borderRadius: 6,
  border: "1px dashed #9ca3af",
  background: "#fff",
  fontSize: 13,
  cursor: "pointer",
  width: "100%",
  marginTop: 4,
};

const submitBtnStyle: React.CSSProperties = {
  padding: "10px 24px",
  borderRadius: 8,
  border: "none",
  background: "#2563eb",
  color: "#fff",
  fontSize: 14,
  fontWeight: 600,
};
