/**
 * Measurably Scoring Engine — Node.js port
 * Mirrors extension/scoring-engine.js for CLI usage
 */

const WORD_RE = /\S+/g;
function wc(t) { const m = t.match(WORD_RE); return m ? m.length : 0; }
function estimateTokens(t) { return Math.ceil(wc(t) / 0.75); }
function containsAny(t, kw) { const l = t.toLowerCase(); return kw.some(k => l.includes(k.toLowerCase())); }
function countMatches(t, kw) { const l = t.toLowerCase(); return kw.reduce((n, k) => n + (l.includes(k.toLowerCase()) ? 1 : 0), 0); }
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

const WEIGHTS = { specificity: 0.25, contextEngineering: 0.2, taskDecomposition: 0.15, iterationQuality: 0.05, tokenEfficiency: 0.15, outputSpecification: 0.2 };

function analyzeSpecificity(text) {
  const words = wc(text);
  let score;
  if (words <= 3) score = 10;
  else if (words <= 6) score = 18;
  else if (words <= 10) score = 25;
  else score = 30;
  if (words >= 10) score += 5;
  if (words >= 20) score += 5;
  if (words >= 40) score += 5;
  const nums = text.match(/\b\d+(\.\d+)?(%|px|em|rem|ms|s|mb|gb|kb)?\b/gi);
  if (nums) score += Math.min(nums.length * 4, 15);
  const tech = ["api","function","class","component","database","table","query","endpoint","schema","interface","module","algorithm","framework","library","typescript","javascript","python","react","node","css","html","sql","json","xml","yaml","docker","kubernetes","aws","gcp","azure","supabase","firebase","graphql","rest"];
  score += Math.min(countMatches(text, tech) * 3, 12);
  const quoted = text.match(/"[^"]+"|'[^']+'/g);
  if (quoted) score += Math.min(quoted.length * 3, 9);
  const vague = ["something","stuff","things","maybe","probably","sort of","kind of","whatever","somehow","etc","and so on"];
  score -= countMatches(text, vague) * 5;
  const actions = ["create","build","write","implement","design","generate","analyze","compare","list","explain","convert","transform","refactor","optimize","debug","fix","add","remove","update","migrate","test","validate","parse","format","calculate"];
  score += Math.min(countMatches(text, actions) * 3, 12);
  return clamp(score, 0, 100);
}

function analyzeContext(text) {
  let score = 20;
  if (containsAny(text, ["you are","act as","as a","your role","pretend you","imagine you","you're a","behave as","role:","persona:"])) score += 15;
  score += Math.min(countMatches(text, ["background:","context:","given that","assuming","here is the context","for context","currently","we have","our system","the project","the codebase","the requirements","the goal is","the problem is","for a","that uses","that handles","that processes","that manages","that connects","that integrates"]) * 8, 20);
  score += Math.min(countMatches(text, ["must","must not","should","should not","do not","don't","avoid","only","ensure","make sure","constraint","requirement","limit","restriction","within","no more than","at least","at most","exactly","between","without","per user","per request","per minute","per second","rate limit","algorithm","pattern","approach","strategy","error handling","validation","logging","keep it simple","keep it clean","keep it minimal","keep it readable"]) * 4, 16);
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

function analyzeDecomposition(text) {
  let score = 35;
  const words = wc(text);
  const numbered = text.match(/(?:^|\n)\s*\d+[.)]\s/g);
  const bullets = text.match(/(?:^|\n)\s*[-*]\s/g);
  const listCount = (numbered?.length || 0) + (bullets?.length || 0);
  if (listCount >= 2) score += Math.min(listCount * 6, 25);
  score += Math.min(countMatches(text, ["step 1","step 2","first,","second,","third,","then,","next,","finally,","after that","followed by","phase","stage","part 1","part 2","lastly"]) * 6, 20);
  const sentences = text.split(/[.!?]+/).filter(s => s.trim().length > 0).length;
  score += Math.min(15, Math.max(0, (sentences - 1) * 5));
  const headings = text.match(/(?:^|\n)#+\s|(?:^|\n)[A-Z][A-Za-z\s]+:/gm);
  if (headings && headings.length >= 2) score += 10;
  if (words > 80 && text.split(/\n\s*\n/).filter(p => p.trim().length > 0).length === 1 && listCount === 0) score -= 10;
  if (words < 15) score = Math.min(score, 50);
  return clamp(score, 0, 100);
}

function analyzeIteration(text) {
  let score = 40;
  score += Math.min(countMatches(text, ["previous","earlier","above","last response","you said","you mentioned","your output","your answer","the result","based on","building on","refine","revise","improve","modify","adjust","change","update this","tweak","instead of","rather than","not quite","close but","almost","keep the","but change","also add","now"]) * 6, 30);
  score += Math.min(countMatches(text, ["good but","this works but","i like","i don't like","the issue is","the problem with","too verbose","too short","not enough","too much","missing","incorrect","wrong","error in","bug in","doesn't work","broken"]) * 5, 15);
  if (text.includes("```") || (text.match(/"/g) || []).length >= 4) score += 8;
  if (containsAny(text, ["keep","maintain","preserve","same style","same format","more","less","shorter","longer","simpler","more detailed","expand on","elaborate"])) score += 8;
  return clamp(score, 0, 100);
}

function analyzeEfficiency(text) {
  const words = wc(text);
  let score = 60;
  if (words >= 10 && words <= 200) score += 15;
  else if (words < 10) score -= 10;
  else if (words > 200 && words <= 400) score += 5;
  else if (words > 400) score -= 10;
  const fc = countMatches(text, ["basically","actually","really","very","just","simply","literally","honestly","obviously","clearly","definitely","absolutely","totally","certainly","i was wondering if","i would like you to","could you please","would it be possible","i think maybe"]);
  if (fc > 2) score -= fc * 3;
  return clamp(score, 0, 100);
}

function analyzeOutput(text) {
  let score = 15;
  score += Math.min(countMatches(text, ["format:","output format","return as","respond with","give me","provide","in the form of","as a","output:","result should","response should","formatted as","structured as"]) * 8, 20);
  if (containsAny(text, ["json","csv","markdown","table","list","bullet","numbered","paragraph","code block","yaml","xml","html","array","object","dictionary"])) score += 12;
  if (containsAny(text, ["words","sentences","paragraphs","lines","brief","concise","detailed","comprehensive","summary","short","long"])) score += 10;
  if (containsAny(text, ["tone:","style:","formal","informal","professional","casual","technical","simple","academic","friendly"])) score += 10;
  if (containsAny(text, ["example output","expected output","should look like","sample output"])) score += 12;
  if (containsAny(text, ["include","exclude","omit","skip","leave out","make sure to include","don't include","without"])) score += 8;
  if (containsAny(text, ["section","header","title","introduction","conclusion","summary","overview","breakdown","outline","schema"])) score += 8;
  return clamp(score, 0, 100);
}

const GREETING_RE = /^(hi|hello|hey|sup|yo|howdy|hola|morning|afternoon|evening)\b/i;
const ACK_RE = /^(thanks|thank\s+you|thx|ty|ok|okay|sure|yes|no|yeah|yep|nope|got\s+it|cool|nice|great|awesome|perfect|lol|lmao|haha|hmm|ah|oh|wow)\b/i;
const EMOJI_ONLY_RE = /^[\p{Emoji_Presentation}\p{Extended_Pictographic}\s]+$/u;
const PURE_PUNCTUATION_RE = /^[^a-zA-Z0-9]+$/;

export function isPrompt(text) {
  if (!text || typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (trimmed.length < 3) return false;
  const words = trimmed.split(/\s+/).filter(w => w.length > 0);
  if (words.length < 2 && !/\?/.test(trimmed)) return false;
  if (words.length <= 3 && GREETING_RE.test(trimmed)) return false;
  if (words.length <= 3 && ACK_RE.test(trimmed)) return false;
  try { if (EMOJI_ONLY_RE.test(trimmed)) return false; } catch (e) {}
  if (PURE_PUNCTUATION_RE.test(trimmed)) return false;
  return true;
}

export function scorePrompt(text) {
  const t = (text || "").trim();
  const dims = {
    specificity: analyzeSpecificity(t),
    contextEngineering: analyzeContext(t),
    taskDecomposition: analyzeDecomposition(t),
    iterationQuality: analyzeIteration(t),
    tokenEfficiency: analyzeEfficiency(t),
    outputSpecification: analyzeOutput(t),
  };

  let overall = 0;
  for (const [key, score] of Object.entries(dims)) {
    overall += score * (WEIGHTS[key] || 0);
  }

  return {
    overall: Math.round(clamp(overall, 0, 100)),
    dimensions: dims,
    promptLength: t.length,
    estimatedTokens: estimateTokens(t),
    timestamp: Date.now(),
  };
}
