"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import {
  StreamingDimensionRadar,
  type StreamingInsight,
} from "@/components/streaming-dimension-radar";
import type { DimensionKey } from "@/lib/scoring/types";

/* ──────────────────────────────────────────
   Inline scoring engine (mirrors extension)
   ────────────────────────────────────────── */

const WORD_RE = /\S+/g;
function wc(t: string) { const m = t.match(WORD_RE); return m ? m.length : 0; }
function estimateTokens(t: string) { return Math.ceil(wc(t) / 0.75); }
function containsAny(t: string, kw: string[]) { const l = t.toLowerCase(); return kw.some(k => l.includes(k.toLowerCase())); }
function countMatches(t: string, kw: string[]) { const l = t.toLowerCase(); return kw.reduce((n, k) => n + (l.includes(k.toLowerCase()) ? 1 : 0), 0); }
function clamp(v: number, lo: number, hi: number) { return Math.max(lo, Math.min(hi, v)); }

const WEIGHTS: Record<string, number> = { specificity: 0.2, contextEngineering: 0.2, taskDecomposition: 0.15, iterationQuality: 0.1, tokenEfficiency: 0.15, outputSpecification: 0.2 };

function analyzeSpecificity(text: string) {
  const words = wc(text);
  let score = 30;
  if (words >= 10) score += 5;
  if (words >= 20) score += 5;
  if (words >= 40) score += 5;
  const nums = text.match(/\b\d+(\.\d+)?(%|px|em|rem|ms|s|mb|gb|kb)?\b/gi);
  if (nums) score += Math.min(nums.length * 4, 15);
  const techKw = ["api","function","class","component","database","table","query","endpoint","schema","interface","module","algorithm","framework","library","typescript","javascript","python","react","node","css","html","sql","json","xml","yaml","docker","kubernetes","aws","gcp","azure","supabase","firebase","graphql","rest"];
  score += Math.min(countMatches(text, techKw) * 3, 12);
  const quoted = text.match(/"[^"]+"|'[^']+'/g);
  if (quoted) score += Math.min(quoted.length * 3, 9);
  const vague = ["something","stuff","things","maybe","probably","sort of","kind of","whatever","somehow","etc","and so on"];
  score -= countMatches(text, vague) * 5;
  const actions = ["create","build","write","implement","design","generate","analyze","compare","list","explain","convert","transform","refactor","optimize","debug","fix","add","remove","update","migrate","test","validate","parse","format","calculate"];
  if (countMatches(text, actions) > 0) score += Math.min(countMatches(text, actions) * 3, 12);
  return clamp(score, 0, 100);
}

function analyzeContext(text: string) {
  let score = 20;
  const role = ["you are","act as","as a","your role","pretend you","imagine you","you're a","behave as","role:","persona:"];
  if (containsAny(text, role)) score += 15;
  const ctx = ["background:","context:","given that","assuming","the situation is","here is the context","for context","currently","we have","our system","the project","the codebase","the requirements","the goal is","the objective","the problem is","for a","that uses","that handles","that processes","that manages","that connects","that integrates"];
  score += Math.min(countMatches(text, ctx) * 8, 20);
  const constr = ["must","must not","should","should not","do not","don't","avoid","only","ensure","make sure","constraint","requirement","limit","restriction","within","no more than","at least","at most","exactly","between","without","per user","per request","per minute","per second","rate limit","algorithm","pattern","approach","strategy","error handling","validation","logging","keep it simple","keep it clean","keep it minimal","keep it readable"];
  score += Math.min(countMatches(text, constr) * 4, 16);
  if (containsAny(text, ["for example","e.g.","such as","like this","example:","sample:"])) score += 10;
  if (text.includes("```") || text.includes("    ")) score += 8;
  if (containsAny(text, ["audience","target user","beginner","expert","non-technical","technical","developer"])) score += 8;
  const mdHeaders = text.match(/^#{1,4}\s+.+/gm);
  if (mdHeaders && mdHeaders.length >= 2) score += 8;
  const lines = text.split("\n").filter(l => l.trim().length > 0).length;
  if (lines >= 3) score += 5;
  if (lines >= 6) score += 5;
  return clamp(score, 0, 100);
}

function analyzeDecomposition(text: string) {
  let score = 35;
  const words = wc(text);
  const numbered = text.match(/(?:^|\n)\s*\d+[.)]\s/g);
  const bullets = text.match(/(?:^|\n)\s*[-*]\s/g);
  const listCount = (numbered?.length || 0) + (bullets?.length || 0);
  if (listCount >= 2) score += Math.min(listCount * 6, 25);
  const steps = ["step 1","step 2","first,","second,","third,","then,","next,","finally,","after that","followed by","phase","stage","part 1","part 2","lastly"];
  score += Math.min(countMatches(text, steps) * 6, 20);
  const sentences = text.split(/[.!?]+/).filter(s => s.trim().length > 0).length;
  score += Math.min(15, Math.max(0, (sentences - 1) * 5));
  const headings = text.match(/(?:^|\n)#+\s|(?:^|\n)[A-Z][A-Za-z\s]+:/gm);
  if (headings && headings.length >= 2) score += 10;
  if (words > 80 && text.split(/\n\s*\n/).filter(p => p.trim().length > 0).length === 1 && listCount === 0) score -= 10;
  if (words < 15) score = Math.max(score, 50);
  return clamp(score, 0, 100);
}

function analyzeIteration(text: string) {
  let score = 40;
  const iter = ["previous","earlier","above","last response","you said","you mentioned","your output","your answer","the result","based on","building on","refine","revise","improve","modify","adjust","change","update this","tweak","instead of","rather than","not quite","close but","almost","keep the","but change","also add","now"];
  score += Math.min(countMatches(text, iter) * 6, 30);
  const fb = ["good but","this works but","i like","i don't like","the issue is","the problem with","too verbose","too short","not enough","too much","missing","incorrect","wrong","error in","bug in","doesn't work","broken"];
  score += Math.min(countMatches(text, fb) * 5, 15);
  if (text.includes("```") || (text.match(/"/g) || []).length >= 4) score += 8;
  if (containsAny(text, ["keep","maintain","preserve","same style","same format","more","less","shorter","longer","simpler","more detailed","expand on","elaborate"])) score += 8;
  return clamp(score, 0, 100);
}

function analyzeEfficiency(text: string) {
  const words = wc(text);
  let score = 60;
  if (words >= 10 && words <= 200) score += 15;
  else if (words < 10) score -= 10;
  else if (words > 200 && words <= 400) score += 5;
  else if (words > 400) score -= 10;
  const filler = ["basically","actually","really","very","just","simply","literally","honestly","obviously","clearly","definitely","absolutely","totally","certainly","i was wondering if","i would like you to","could you please","would it be possible","i think maybe"];
  const fc = countMatches(text, filler);
  if (fc > 2) score -= fc * 3;
  return clamp(score, 0, 100);
}

function analyzeOutput(text: string) {
  let score = 15;
  const fmt = ["format:","output format","return as","respond with","give me","provide","in the form of","as a","output:","result should","response should","formatted as","structured as"];
  score += Math.min(countMatches(text, fmt) * 8, 20);
  if (containsAny(text, ["json","csv","markdown","table","list","bullet","numbered","paragraph","code block","yaml","xml","html","array","object","dictionary"])) score += 12;
  if (containsAny(text, ["words","sentences","paragraphs","lines","brief","concise","detailed","comprehensive","summary","short","long"])) score += 10;
  if (containsAny(text, ["tone:","style:","formal","informal","professional","casual","technical","simple","academic","friendly"])) score += 10;
  if (containsAny(text, ["example output","expected output","should look like","sample output"])) score += 12;
  if (containsAny(text, ["include","exclude","omit","skip","leave out","make sure to include","don't include","without"])) score += 8;
  if (containsAny(text, ["section","header","title","introduction","conclusion","summary","overview","breakdown","outline","schema"])) score += 8;
  return clamp(score, 0, 100);
}

interface ScoreResult {
  overall: number;
  dimensions: { key: string; name: string; score: number; color: string }[];
  tokens: number;
}

function scorePrompt(text: string): ScoreResult {
  const t = (text || "").trim();
  const dims = [
    { key: "specificity", name: "Specificity", score: analyzeSpecificity(t), color: "#0d9488" },
    { key: "contextEngineering", name: "Context", score: analyzeContext(t), color: "#14b8a6" },
    { key: "taskDecomposition", name: "Structure", score: analyzeDecomposition(t), color: "#06b6d4" },
    { key: "iterationQuality", name: "Iteration", score: analyzeIteration(t), color: "#22d3ee" },
    { key: "tokenEfficiency", name: "Efficiency", score: analyzeEfficiency(t), color: "#10b981" },
    { key: "outputSpecification", name: "Output Spec", score: analyzeOutput(t), color: "#f59e0b" },
  ];
  let overall = 0;
  for (const d of dims) overall += d.score * (WEIGHTS[d.key] || 0);
  return { overall: Math.round(clamp(overall, 0, 100)), dimensions: dims, tokens: estimateTokens(t) };
}

/* ──────────────────────────────────────────
   Radar Chart (pure SVG)
   ────────────────────────────────────────── */

function RadarChart({ dimensions, size = 200 }: { dimensions: ScoreResult["dimensions"]; size?: number }) {
  const cx = size / 2;
  const cy = size / 2;
  const r = size * 0.38;
  const n = dimensions.length;

  const getPoint = (i: number, value: number) => {
    const angle = (Math.PI * 2 * i) / n - Math.PI / 2;
    const dist = (value / 100) * r;
    return { x: cx + dist * Math.cos(angle), y: cy + dist * Math.sin(angle) };
  };

  const rings = [25, 50, 75, 100];

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="radar-chart">
      {/* Grid rings */}
      {rings.map(v => {
        const pts = Array.from({ length: n }, (_, i) => getPoint(i, v));
        return (
          <polygon
            key={v}
            points={pts.map(p => `${p.x},${p.y}`).join(" ")}
            fill="none"
            stroke="var(--border)"
            strokeWidth="0.5"
            opacity={0.5}
          />
        );
      })}
      {/* Axis lines */}
      {dimensions.map((_, i) => {
        const p = getPoint(i, 100);
        return <line key={i} x1={cx} y1={cy} x2={p.x} y2={p.y} stroke="var(--border)" strokeWidth="0.5" opacity={0.3} />;
      })}
      {/* Data polygon */}
      <polygon
        points={dimensions.map((d, i) => { const p = getPoint(i, d.score); return `${p.x},${p.y}`; }).join(" ")}
        fill="rgba(13, 148, 136, 0.15)"
        stroke="#0d9488"
        strokeWidth="2"
        strokeLinejoin="round"
        className="radar-polygon"
      />
      {/* Data points */}
      {dimensions.map((d, i) => {
        const p = getPoint(i, d.score);
        return <circle key={d.key} cx={p.x} cy={p.y} r="3.5" fill={d.color} className="radar-dot" />;
      })}
      {/* Labels */}
      {dimensions.map((d, i) => {
        const p = getPoint(i, 118);
        return (
          <text
            key={`label-${d.key}`}
            x={p.x}
            y={p.y}
            textAnchor="middle"
            dominantBaseline="middle"
            fill="var(--muted-foreground)"
            fontSize="9"
            fontFamily="var(--font-mono), monospace"
          >
            {d.name}
          </text>
        );
      })}
    </svg>
  );
}

/* ──────────────────────────────────────────
   Score Ring SVG
   ────────────────────────────────────────── */

function ScoreRing({ score, size = 120 }: { score: number; size?: number }) {
  const r = (size - 12) / 2;
  const circumference = 2 * Math.PI * r;
  const offset = circumference - (score / 100) * circumference;

  const color = score >= 75 ? "#34d399" : score >= 50 ? "#fbbf24" : "#f87171";

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--border)" strokeWidth="5" opacity={0.3} />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={color}
        strokeWidth="5"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
        className="score-ring-animated"
      />
      <text x={size / 2} y={size / 2 - 4} textAnchor="middle" fill="var(--foreground)" fontSize="28" fontWeight="800" fontFamily="var(--font-mono), monospace">
        {score}
      </text>
      <text x={size / 2} y={size / 2 + 14} textAnchor="middle" fill="var(--muted-foreground)" fontSize="8" letterSpacing="0.15em" fontFamily="var(--font-mono), monospace">
        AES
      </text>
    </svg>
  );
}

/* ──────────────────────────────────────────
   Main Component
   ────────────────────────────────────────── */

const EXAMPLE_PROMPTS = [
  "Help me write some code",
  "Build a REST API endpoint in Express.js that accepts POST requests to /api/users, validates email format and password strength (min 8 chars, 1 uppercase, 1 number), stores in PostgreSQL with bcrypt hashing, and returns a JWT token. Handle duplicate emails with a 409 status. Use TypeScript with Zod validation.",
  "You are a senior React developer. Refactor this component to use the compound component pattern:\n\n```tsx\n// current: monolithic Dropdown with 12 props\n<Dropdown items={items} onSelect={fn} ... />\n```\n\nRequirements:\n1. Split into Dropdown.Root, Dropdown.Trigger, Dropdown.Menu, Dropdown.Item\n2. Use React context for shared state\n3. Keep the same external API as a convenience wrapper\n4. Add keyboard navigation (arrow keys + enter)\n\nReturn the refactored code with brief inline comments explaining each piece.",
];

export function LivePromptScorer() {
  const [text, setText] = useState("");
  const [result, setResult] = useState<ScoreResult | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Streaming radar state
  const [authToken, setAuthToken] = useState<string | undefined>(undefined);
  const [focusedDimension, setFocusedDimension] = useState<DimensionKey>("specificity");
  const [streamTrigger, setStreamTrigger] = useState(0);
  const [_lastInsight, setLastInsight] = useState<StreamingInsight | null>(null);
  const streamDebounceRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Try to pick up auth token from session storage (set by auth provider)
  useEffect(() => {
    const stored = sessionStorage.getItem("pt_access_token");
    if (stored) setAuthToken(stored);
  }, []);

  const handleChange = useCallback((value: string) => {
    setText(value);
    clearTimeout(debounceRef.current);
    clearTimeout(streamDebounceRef.current);
    if (value.trim().length < 2) {
      setResult(null);
      return;
    }
    debounceRef.current = setTimeout(() => {
      setResult(scorePrompt(value));
    }, 150);
    // Debounce stream trigger at 800ms so we don't blast the API on every keystroke
    if (authToken) {
      streamDebounceRef.current = setTimeout(() => {
        setStreamTrigger((n) => n + 1);
      }, 800);
    }
  }, [authToken]);

  const tryExample = useCallback((idx: number) => {
    const prompt = EXAMPLE_PROMPTS[idx];
    setText(prompt);
    setResult(scorePrompt(prompt));
    textareaRef.current?.focus();
    if (authToken) setStreamTrigger((n) => n + 1);
  }, [authToken]);

  // Auto-resize textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = Math.min(textareaRef.current.scrollHeight, 200) + "px";
    }
  }, [text]);

  return (
    <div className="scorer-container">
      <div className="scorer-grid">
        {/* Input side */}
        <div className="scorer-input-panel">
          <div className="scorer-input-header">
            <div className="scorer-dot-row">
              <span className="scorer-dot" style={{ background: "#f87171" }} />
              <span className="scorer-dot" style={{ background: "#fbbf24" }} />
              <span className="scorer-dot" style={{ background: "#34d399" }} />
            </div>
            <span className="scorer-input-label">prompt_scorer.live</span>
          </div>
          <textarea
            ref={textareaRef}
            value={text}
            onChange={e => handleChange(e.target.value)}
            placeholder="Type any AI prompt to see your score..."
            className="scorer-textarea"
            rows={4}
            spellCheck={false}
          />
          <div className="scorer-examples">
            <span className="scorer-examples-label">Try:</span>
            <button onClick={() => tryExample(0)} className="scorer-example-btn">Vague prompt</button>
            <button onClick={() => tryExample(1)} className="scorer-example-btn">Good prompt</button>
            <button onClick={() => tryExample(2)} className="scorer-example-btn">Expert prompt</button>
          </div>
        </div>

        {/* Output side */}
        <div className="scorer-output-panel">
          {result ? (
            <>
              <div className="scorer-output-top">
                <ScoreRing score={result.overall} />
                <div className="scorer-meta">
                  <div className="scorer-meta-row">
                    <span className="scorer-meta-label">Tokens</span>
                    <span className="scorer-meta-value">{result.tokens}</span>
                  </div>
                  <div className="scorer-meta-row">
                    <span className="scorer-meta-label">Words</span>
                    <span className="scorer-meta-value">{wc(text)}</span>
                  </div>
                  <div className="scorer-meta-row">
                    <span className="scorer-meta-label">Grade</span>
                    <span className="scorer-meta-value" style={{ color: result.overall >= 75 ? "#34d399" : result.overall >= 50 ? "#fbbf24" : "#f87171" }}>
                      {result.overall >= 80 ? "Expert" : result.overall >= 65 ? "Strong" : result.overall >= 50 ? "Average" : result.overall >= 35 ? "Weak" : "Novice"}
                    </span>
                  </div>
                </div>
              </div>
              <div className="scorer-radar-wrap">
                <RadarChart dimensions={result.dimensions} size={180} />
              </div>
              <div className="scorer-dims">
                {result.dimensions.map(d => (
                  <div
                    key={d.key}
                    className="scorer-dim-row"
                    onClick={() => {
                      setFocusedDimension(d.key as DimensionKey);
                      if (authToken) setStreamTrigger((n) => n + 1);
                    }}
                    style={{ cursor: authToken ? "pointer" : "default", borderRadius: "6px", padding: "2px 4px", transition: "background 0.15s", background: focusedDimension === d.key && authToken ? "rgba(13,148,136,0.08)" : "transparent" }}
                  >
                    <span className="scorer-dim-name">{d.name}</span>
                    <div className="scorer-dim-bar-track">
                      <div className="scorer-dim-bar-fill" style={{ width: `${d.score}%`, background: d.color }} />
                    </div>
                    <span className="scorer-dim-score" style={{ color: d.color }}>{d.score}</span>
                  </div>
                ))}
              </div>
              {/* Live streaming dimension coaching — only shown when authenticated */}
              {authToken && result && (
                <div style={{ marginTop: "12px" }}>
                  <StreamingDimensionRadar
                    prompt={text}
                    dimension={focusedDimension}
                    authToken={authToken}
                    onInsightReady={setLastInsight}
                    trigger={streamTrigger}
                  />
                </div>
              )}
              <Link href="/auth/signup" className="scorer-cta">
                Track over time — free <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </>
          ) : (
            <div className="scorer-empty">
              <div className="scorer-empty-ring">
                <ScoreRing score={0} />
              </div>
              <p className="scorer-empty-text">
                Type a prompt to see your<br />AI Effectiveness Score
              </p>
              <p className="scorer-empty-sub">
                Scoring runs locally in your browser.<br />Nothing leaves this page.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
