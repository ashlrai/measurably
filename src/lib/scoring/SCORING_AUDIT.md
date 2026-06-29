# Scoring Audit — Heuristic Dimension Analysis

Pattern-to-score mapping, detected anti-patterns, and recommended calibration notes derived from the `dimension-coverage.test.ts` audit suite.

## Dimensions Overview

| Dimension             | Default Weight | Score Range (typical) | Key Signals                                      |
|-----------------------|---------------|----------------------|--------------------------------------------------|
| Specificity           | 25%           | 0–90                 | Technical terms, quantifiers, file refs, verbs   |
| Context Engineering   | 20%           | 15–90                | Background patterns, role assignment, constraints|
| Task Decomposition    | 15%           | 0–85                 | Numbered lists, bullet lists, step phrases, headers |
| Iteration Quality     | 5%            | 25–75 (initial), 35–100 (refinement) | Prior output refs, targeted edits, line refs |
| Token Efficiency      | 15%           | 0–85                 | Filler words (penalty), redundant phrases (penalty), preamble (penalty) |
| Output Specification  | 20%           | 10–90                | Format patterns, length constraints, quality criteria |

---

## Pattern → Score Mapping

### Specificity

| Pattern                         | Typical Score | Notes                                                       |
|---------------------------------|--------------|-------------------------------------------------------------|
| Technical dense (API names, types, file refs) | 55–80 | Capped by diminishing returns per signal type (max 5 each) |
| Vague language only (`stuff`, `things`, `nice`) | 5–25 | vaguePenalty up to 30 pts, coherencePenalty 20 pts possible |
| Short (≤ 3 words)               | 10–20        | Base score floors at 10; cap at 50 for < 10 words           |
| Keyword stuffed (technical ratio > 30%) | 10–40 | `stuffingPenalty` = 20 pts; coherence check fires            |
| File references present          | +5–10 pts    | `fileRefCount` bonus, capped at 10                          |
| Quantifiers present (`3 endpoints`, `200ms`) | +5–15 pts | `quantifierBonus` capped at 15                         |

### Context Engineering

| Pattern                         | Typical Score | Notes                                                       |
|---------------------------------|--------------|-------------------------------------------------------------|
| Full context (role + background + constraints + examples) | 70–90 | maxSignals = 8; ratio * 90 + length bonus |
| Role assignment only             | 25–40        | +1 signal out of 8; no background = low ratio               |
| No context, short prompt (< 5 words) | 20 (base) | Short prompts don't need context; base score 20          |
| No context, long prompt (> 30 words) | 15 (floor) | Long prompts should provide context                      |
| Tech stack named (`using React, Supabase`) | +1–2 signals | BACKGROUND_PATTERNS match; length bonus if > 50 words |
| Code blocks / inline code        | +0.5–1 signal | Grounding signal                                          |

### Task Decomposition

| Pattern                         | Typical Score | Notes                                                       |
|---------------------------------|--------------|-------------------------------------------------------------|
| Numbered list (≥ 4 items)        | 55–75        | `structureScore` += min(30, items * 8)                      |
| Bullet list (≥ 4 items)          | 45–65        | `structureScore` += min(20, items * 5)                      |
| Section headers (≥ 2)            | +8–15 pts    | `structureScore` += min(15, headers * 8)                    |
| Conjunction chains (≥ 3 "and also") | −5–15 pts | `chainPenalty` up to 15                                  |
| Long unstructured (> 60 words, no structure) | 15–35 | `ramblingPenalty` = min(30, (words-60)*0.3)          |
| Short (< 15 words)               | 30 or 50     | Fast-path: 30 if no clear verb, 50 if imperative/question   |

### Iteration Quality

| Pattern                         | Typical Score | Notes                                                       |
|---------------------------------|--------------|-------------------------------------------------------------|
| Prior output ref + targeted edit + line ref | 70–95 | signalScore = 15+25+15 = 55; raw = 35+55 = 90         |
| Prior output ref only            | 50–60        | +15 signal pts                                              |
| Wholesale rewrite (`from scratch`) | 20–35    | −10 pts when no targeted edit; weak iteration signal        |
| Initial prompt (no refinement signals) | 35–70 | Base 35 + readiness bonuses; capped at 70               |
| Initial + modular structure + testable criteria | 55–70 | Three readiness bonuses trigger                       |
| Iteration-ready initial (`v1`, `start with draft`) | 45–55 | +10 pts for iteration hooks                         |

### Token Efficiency

| Pattern                         | Typical Score | Notes                                                       |
|---------------------------------|--------------|-------------------------------------------------------------|
| Direct, no filler, code block    | 70–85        | Base 75 + code bonus; minimal penalty                       |
| Filler-heavy (`just`, `really`, `basically`, `actually`) | 20–40 | fillerPenalty up to 25 pts                  |
| Excessive politeness (≥ 3 "please/thank you") | 30–50 | politenessPenalty up to 15 pts               |
| Redundant phrases (≥ 2)          | 35–55        | redundantPenalty up to 20 pts                               |
| Greeting/preamble present        | −5 pts       | preamblePenalty = 5                                         |
| Code block present               | +5–10 pts    | codeBonus up to 10                                          |
| Very short (< 5 words) + actionable | 75 (fixed) | Fast-path for terse actionable prompts                   |

### Output Specification

| Pattern                         | Typical Score | Notes                                                       |
|---------------------------------|--------------|-------------------------------------------------------------|
| Format + length + quality + example | 65–90    | Signals: 1.5+1+1+1.5 = 5/7; ratio * 80 + 15 ≈ 72          |
| Format only (`Return as JSON`)   | 30–45        | 1.5/7 signals = 21%; 15 + 0.21*80 ≈ 32                     |
| No spec, long prompt (> 30 words) | 10 (floor) | `raw = 10` when signals === 0 and words > 30                |
| Short question (< 10 words)      | 20–30        | Short prompts not penalized for missing spec                |
| Quality criteria only (`production-ready`) | 25–40 | +1 signal; weak without format                       |

---

## Detected Anti-Patterns

### 1. Keyword Stuffing (Specificity)
- **Trigger**: `technicalRatio > 0.3` (technical terms > 30% of words)
- **Penalty**: −20 points (`stuffingPenalty`)
- **Symptom**: List of API names, frameworks, or tools with no coherent request
- **Example**: `api sdk json yaml typescript react python docker kubernetes aws`

### 2. Role Stuffing (Context Engineering)
- **Trigger**: Multiple redundant `you are a / act as a` patterns
- **Effect**: Only 1 signal credit despite multiple matches (`Math.min(2, bgMatches)`)
- **Symptom**: `"You are a senior X. You are an expert Y. You are a world-class Z."`

### 3. Conjunction Chaining (Task Decomposition)
- **Trigger**: `CONJUNCTION_CHAIN` regex fires ≥ 3 times
- **Penalty**: Up to −15 pts (`chainPenalty`)
- **Symptom**: "build X and also do Y and also add Z and also handle W"

### 4. Wholesale Rewrite (Iteration Quality)
- **Trigger**: `WHOLESALE_REWRITE` patterns (`from scratch`, `rewrite everything`)
- **Effect**: −10 points when no targeted edit present
- **Symptom**: "Scrap that and start over. Rewrite everything from scratch."

### 5. Filler Word Overload (Token Efficiency)
- **Trigger**: `fillerRatio > ~0.1` (`fillerCount / words`)
- **Penalty**: Up to −25 pts
- **Symptom**: "just really basically actually literally simply quite very..."

### 6. Contradictory Format Stuffing (Output Specification)
- **Trigger**: Multiple FORMAT_PATTERNS match (signals capped at 7/7 max)
- **Effect**: Score plateaus at ~90 regardless of additional format keywords
- **Symptom**: "Return as JSON, YAML, TypeScript, markdown, CSV, and XML."

---

## Calibration Recommendations

### High-Confidence (no action needed)
- Empty prompt → 0 everywhere: correct
- `estimatedTokens = ceil(length / 4)`: deterministic, correct
- Ordering invariants (technical > vague, structured > unstructured) hold consistently

### Calibration Opportunities

#### 1. Specificity: short single-sentence prompts cap at 50
- **Current behavior**: `words < 10` → `raw = min(50, raw)`
- **Observation**: A well-written 8-word technical sentence can still score meaningfully high if it has file refs, quantifiers, and a concrete verb
- **Recommendation**: Consider raising the cap to 60 for prompts that satisfy ≥ 3 positive signals while having < 10 words

#### 2. Context Engineering: no-context short prompts
- **Current behavior**: `words < 5 && signals === 0` → score = 20 (fixed)
- **Observation**: A 3-word question like "What is async?" gets the same score as a 3-word command "Build something" — but questions arguably need less context
- **Recommendation**: Detect `?` presence and give +5 pts for questions at the short-prompt tier

#### 3. Iteration Quality: initial prompts capped at 70
- **Current behavior**: `clamp(readinessScore, 0, 70)` for non-refinement prompts
- **Observation**: A perfectly structured initial prompt with testable criteria, modular structure, and v1 language gets capped at 70 — this is intentional but may feel unfair
- **Recommendation**: Keep the cap; document it clearly in UI tooltips as "refinement prompts can unlock higher scores"

#### 4. Token Efficiency baseline: 75 for prompts ≥ 5 words
- **Current behavior**: Base score = 75 before penalties
- **Observation**: Prompts with no filler still start at 75 — this means the median prompt scores high on efficiency without doing anything special
- **Recommendation**: Consider reducing base to 65 to better differentiate clean vs. exemplary prompts, and reserving 75–85 for prompts with code blocks + no filler

#### 5. Output Specification: heavy penalty for long prompts with no spec
- **Current behavior**: `words > 30 && signals === 0` → raw = 10
- **Observation**: A 35-word prompt explaining a complex algorithm but asking an open-ended question scores 10 — this may be too aggressive
- **Recommendation**: Use `words > 50` as the threshold for the strict penalty, keeping the 10 floor but giving 30-50 word prompts a 20-25 floor

---

## Benchmark Targets

| Metric   | Target | Notes                                                         |
|----------|--------|---------------------------------------------------------------|
| P50      | < 1ms  | Typical prompts (< 500 chars)                                 |
| P95      | < 5ms  | Audit suite target including 100+ char prompts                |
| P99      | < 10ms | Very long prompts (1000+ chars with regex matching)           |
| Max      | < 20ms | Worst-case (10000-char stress test)                           |

The scoring engine is synchronous and CPU-bound. All regex patterns use global flags with `match()` resets per call — no persistent state between invocations.

---

## Test File Locations

| File                              | Purpose                                                      |
|-----------------------------------|--------------------------------------------------------------|
| `__tests__/audit-prompts.ts`      | 100+ curated test prompts organized by pattern               |
| `__tests__/dimension-coverage.test.ts` | 8 test suites, invariant checks, benchmark, sweep     |
| `__tests__/analyzers.test.ts`     | Unit tests for individual analyzer functions                 |
| `__tests__/engine.test.ts`        | Integration tests for `scorePrompt` and `getQuickTip`        |
