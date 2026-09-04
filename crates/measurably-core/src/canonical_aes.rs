//! Native compatibility implementation of the canonical TypeScript AES scorer.
//!
//! This module intentionally does not implement `AuthoritativePromptScorerV1`.
//! Its six legacy AES dimensions are not positionally compatible with the
//! readiness dimensions in event schema v1. It exists so parity can be proven
//! before any separately reviewed persistence-contract migration.

use std::{collections::HashMap, sync::LazyLock};

use measurably_contracts::MAX_PROMPT_BYTES;
use regex::Regex;
use thiserror::Error;
use zeroize::Zeroizing;

pub const CANONICAL_AES_ENGINE_VERSION_V1: &str = "2.0.0-alpha.1";
pub const CANONICAL_AES_RUBRIC_VERSION_V1: &str = "build-1.0.0";

pub const RECOMMEND_SPECIFICITY: &str = "improve.specificity";
pub const RECOMMEND_CONTEXT_ENGINEERING: &str = "improve.context_engineering";
pub const RECOMMEND_TASK_DECOMPOSITION: &str = "improve.task_decomposition";
pub const RECOMMEND_ITERATION_QUALITY: &str = "improve.iteration_quality";
pub const RECOMMEND_TOKEN_EFFICIENCY: &str = "improve.token_efficiency";
pub const RECOMMEND_OUTPUT_SPECIFICATION: &str = "improve.output_specification";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
pub enum CanonicalAesScoreError {
    #[error("canonical AES prompt exceeds the local input limit")]
    PromptTooLarge,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CanonicalAesDimensionsV1 {
    pub specificity: u8,
    pub context_engineering: u8,
    pub task_decomposition: u8,
    pub iteration_quality: u8,
    pub token_efficiency: u8,
    pub output_specification: u8,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CanonicalAesScoreV1 {
    pub overall: u8,
    pub dimensions: CanonicalAesDimensionsV1,
    pub recommendation_template_id: &'static str,
}

#[derive(Debug, Default, Clone, Copy)]
pub struct CanonicalAesScorerV1;

#[derive(Debug, Clone, Copy)]
struct DimensionResult {
    score: u8,
    has_tips: bool,
}

impl CanonicalAesScorerV1 {
    /// Scores with the default, uncalibrated TypeScript AES behavior.
    ///
    /// This result is an in-memory migration oracle. It does not contain prompt
    /// text, feedback prose, or an event-schema readiness projection.
    pub fn score(self, prompt: &str) -> Result<CanonicalAesScoreV1, CanonicalAesScoreError> {
        if prompt.len() > MAX_PROMPT_BYTES {
            return Err(CanonicalAesScoreError::PromptTooLarge);
        }

        // Rust's multiline anchors recognize LF, while non-u ECMAScript also
        // recognizes CR, U+2028, and U+2029. Normalize only this transient view
        // and wipe the full-prompt copy on drop.
        let normalized_lines = normalize_javascript_line_terminators(prompt);
        let multiline_prompt = normalized_lines
            .as_ref()
            .map_or(prompt, |normalized| normalized.as_str());
        let specificity = analyze_specificity(prompt);
        let context_engineering = analyze_context_engineering(prompt, multiline_prompt);
        let task_decomposition = analyze_task_decomposition(prompt, multiline_prompt);
        let iteration_quality = analyze_iteration_quality(prompt, multiline_prompt);
        let token_efficiency = analyze_token_efficiency(prompt);
        let output_specification = analyze_output_specification(prompt);

        let dimensions = CanonicalAesDimensionsV1 {
            specificity: specificity.score,
            context_engineering: context_engineering.score,
            task_decomposition: task_decomposition.score,
            iteration_quality: iteration_quality.score,
            token_efficiency: token_efficiency.score,
            output_specification: output_specification.score,
        };
        let overall = clamp(
            f64::from(dimensions.specificity) * 0.25
                + f64::from(dimensions.context_engineering) * 0.20
                + f64::from(dimensions.task_decomposition) * 0.15
                + f64::from(dimensions.iteration_quality) * 0.05
                + f64::from(dimensions.token_efficiency) * 0.15
                + f64::from(dimensions.output_specification) * 0.20,
        );
        let recommendation_template_id = lowest_actionable_dimension([
            (specificity, RECOMMEND_SPECIFICITY),
            (context_engineering, RECOMMEND_CONTEXT_ENGINEERING),
            (task_decomposition, RECOMMEND_TASK_DECOMPOSITION),
            (iteration_quality, RECOMMEND_ITERATION_QUALITY),
            (token_efficiency, RECOMMEND_TOKEN_EFFICIENCY),
            (output_specification, RECOMMEND_OUTPUT_SPECIFICATION),
        ]);

        Ok(CanonicalAesScoreV1 {
            overall,
            dimensions,
            recommendation_template_id,
        })
    }
}

fn normalize_javascript_line_terminators(prompt: &str) -> Option<Zeroizing<String>> {
    if !prompt
        .chars()
        .any(|value| matches!(value, '\r' | '\u{2028}' | '\u{2029}'))
    {
        return None;
    }

    let mut normalized = Zeroizing::new(String::with_capacity(prompt.len()));
    for value in prompt.chars() {
        normalized.push(if matches!(value, '\r' | '\u{2028}' | '\u{2029}') {
            '\n'
        } else {
            value
        });
    }
    Some(normalized)
}

fn lowest_actionable_dimension(dimensions: [(DimensionResult, &'static str); 6]) -> &'static str {
    let mut lowest_id = RECOMMEND_SPECIFICITY;
    let mut lowest_score = u16::MAX;
    for (dimension, recommendation_id) in dimensions {
        if dimension.has_tips && u16::from(dimension.score) < lowest_score {
            lowest_score = u16::from(dimension.score);
            lowest_id = recommendation_id;
        }
    }
    lowest_id
}

fn clamp(value: f64) -> u8 {
    value.round().clamp(0.0, 100.0) as u8
}

// JavaScript's `\s` is not identical to Rust's Unicode `White_Space` class.
// Keeping the word-count split explicit avoids locale and U+0085 drift.
fn is_ecmascript_whitespace(value: char) -> bool {
    matches!(
        value,
        '\u{0009}' | '\u{000B}' | '\u{000C}' | '\u{0020}' | '\u{00A0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200A}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202F}'
                | '\u{205F}'
                | '\u{3000}'
                | '\u{FEFF}'
                | '\n'
                | '\r'
    )
}

fn word_count(prompt: &str) -> usize {
    prompt
        .split(is_ecmascript_whitespace)
        .filter(|part| !part.is_empty())
        .count()
}

fn count(regex: &Regex, prompt: &str) -> usize {
    regex.find_iter(prompt).count()
}

fn any(regexes: &[&LazyLock<Regex>], prompt: &str) -> bool {
    regexes.iter().any(|regex| regex.is_match(prompt))
}

fn matched_count(regexes: &[&LazyLock<Regex>], prompt: &str) -> usize {
    regexes
        .iter()
        .filter(|regex| regex.is_match(prompt))
        .count()
}

macro_rules! static_regex {
    ($name:ident, $pattern:literal) => {
        static $name: LazyLock<Regex> = LazyLock::new(|| {
            compile_non_unicode_ecmascript_regex($pattern)
                .expect(concat!("invalid canonical AES regex: ", stringify!($name)))
        });
    };
}

const ECMASCRIPT_SPACE_CLASS: &str = r"[\x09\x0B\x0C\x20\u{00A0}\u{1680}\u{2000}-\u{200A}\u{2028}\u{2029}\u{202F}\u{205F}\u{3000}\u{FEFF}\n\r]";
const ECMASCRIPT_WORD_SPACE_CLASS: &str = r"[A-Za-z0-9_\x09\x0B\x0C\x20\u{00A0}\u{1680}\u{2000}-\u{200A}\u{2028}\u{2029}\u{202F}\u{205F}\u{3000}\u{FEFF}\n\r]";
const ECMASCRIPT_SPACE_HYPHEN_CLASS: &str = r"[\x09\x0B\x0C\x20\u{00A0}\u{1680}\u{2000}-\u{200A}\u{2028}\u{2029}\u{202F}\u{205F}\u{3000}\u{FEFF}\n\r-]";

fn compile_non_unicode_ecmascript_regex(source: &str) -> Result<Regex, regex::Error> {
    // JavaScript patterns in the oracle do not use the `u` flag. Translate the
    // character classes whose Rust defaults are Unicode-aware before compiling.
    // Patterns are static and contain none of these escape sequences literally.
    let translated = source
        .replace(r"[\w\s]", ECMASCRIPT_WORD_SPACE_CLASS)
        .replace(r"[\w-]", r"[A-Za-z0-9_-]")
        .replace(r"[\s-]", ECMASCRIPT_SPACE_HYPHEN_CLASS)
        .replace(r"[\d,.]", r"[0-9,.]")
        .replace(r"\b", r"(?-u:\b)")
        .replace(r"\w", r"(?-u:\w)")
        .replace(r"\d", r"[0-9]")
        .replace(r"\s", ECMASCRIPT_SPACE_CLASS);
    Regex::new(&translated)
}

static_regex!(
    VAGUE_WORDS,
    r"(?i)\b(good|nice|thing|things|stuff|something|somehow|maybe|probably|kind\s+of|sort\s+of|etc|a\s+bit|pretty\s+much|more\s+or\s+less|whatever|some|certain|various|appropriate|suitable|relevant|proper|right|correct|interesting|great|awesome|cool|fine|okay|ok)\b"
);
static_regex!(
    QUANTIFIERS,
    r"(?i)\b(\d+[\d,.]*%?|\d+(?:st|nd|rd|th)?|zero|one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|million)\b"
);
static_regex!(
    TECHNICAL_TERMS,
    r"(?i)\b(api|sdk|css|html|json|xml|yaml|sql|http|https|rest|graphql|oauth|jwt|uuid|regex|async|await|promise|callback|middleware|endpoint|schema|migration|docker|kubernetes|webpack|vite|typescript|javascript|python|rust|golang|react|vue|angular|svelte|nextjs|express|django|flask|postgres|mysql|redis|mongodb|elasticsearch|aws|gcp|azure|ci/cd|git|npm|yarn|pnpm)\b"
);
static_regex!(NAMED_ENTITIES, r"\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*\b");
static_regex!(
    CONCRETE_VERBS,
    r"(?i)\b(create|build|implement|generate|parse|validate|transform|convert|fetch|render|serialize|deserialize|authenticate|authorize|encrypt|decrypt|compress|decompress|deploy|migrate|refactor|optimize|cache|index|sort|filter|map|reduce|merge|split|format|sanitize|normalize|extract|inject|emit|subscribe|publish|route|redirect|proxy|stream|batch|queue|poll|retry|throttle|debounce)\b"
);
static_regex!(
    FILE_REFERENCES,
    r"(?i)\b[\w-]+\.(ts|tsx|js|jsx|py|rs|go|java|rb|css|scss|html|json|yaml|yml|toml|sql|md|txt|csv|env|config|lock)\b"
);
static_regex!(
    ACTION_VERBS,
    r"(?i)\b(explain|describe|write|list|tell|show|find|help|make|give|compare|summarize|analyze|design|plan|review|suggest|recommend|define|outline|clarify)\b"
);
static_regex!(
    SHORT_ACTION_VERBS,
    r"(?i)\b(create|build|implement|write|explain|describe|list|show|find|make|compare|analyze|design|generate|parse|validate|fix|refactor|optimize|deploy)\b"
);

static_regex!(
    BACKGROUND_1,
    r"(?i)\b(i'?m\s+(working\s+on|building|developing|creating)|we'?re\s+(building|working\s+on|developing)|the\s+project\s+(is|uses)|the\s+codebase\s+(is|uses)|our\s+(app|application|system|service|platform)\s+(is|uses))"
);
static_regex!(
    BACKGROUND_2,
    r"(?i)\b(given\s+that|assuming|the\s+current\s+(state|situation|setup))"
);
static_regex!(BACKGROUND_3, r"(?i)\b(background|context)\s*:");
static_regex!(
    BACKGROUND_4,
    r"(?im)^#{1,4}\s+(context|background|requirements?|task|goal|constraints?|setup)"
);
static_regex!(
    BACKGROUND_5,
    r"(?i)\b(tech\s+stack|stack\s+is|using\s+(react|vue|angular|next|express|django|flask|rails|typescript|python|rust|go|java|postgres|mysql|redis|supabase|prisma|drizzle))"
);
static_regex!(
    BACKGROUND_6,
    r"(?i)\b(i\s+need|we\s+need|the\s+goal\s+is|the\s+problem\s+is)"
);
static_regex!(
    BACKGROUND_7,
    r"(?i)\b(for\s+a\s+\w+\s+(app|application|website|project|system|service|api|tool))"
);
static_regex!(
    BACKGROUND_8,
    r"(?i)\b(that\s+(uses|handles|processes|manages|connects|integrates))\b"
);
static_regex!(
    ROLE_ASSIGNMENT,
    r"(?i)\b(you\s+are\s+a|act\s+as\s+a|as\s+a\s+senior|as\s+an?\s+expert|your\s+role\s+is|imagine\s+you'?re)\b"
);
static_regex!(
    CONSTRAINT_1,
    r"(?i)\b(must\s+not|do\s+not|don'?t|never|avoid|constraint|requirement|limitation|restriction)\b"
);
static_regex!(
    CONSTRAINT_2,
    r"(?i)\b(only\s+use|prefer|prioritize|ensure\s+that|make\s+sure)\b"
);
static_regex!(
    CONSTRAINT_3,
    r"(?i)\b(compatible\s+with|support(?:s|ing)?|backward|forward)\b"
);
static_regex!(
    CONSTRAINT_4,
    r"(?i)\b(limit(?:s|ed)?\s+to|per\s+(user|ip|request|minute|second|hour|day))\b"
);
static_regex!(
    CONSTRAINT_5,
    r"(?i)\b(use\s+a?\s*[\w\s]{1,30}(algorithm|pattern|approach|strategy|method|technique))\b"
);
static_regex!(
    CONSTRAINT_6,
    r"(?i)\b(include\s+(error\s+handling|tests?|validation|logging|comments))\b"
);
static_regex!(
    CONSTRAINT_7,
    r"(?i)\b(keep\s+it\s+(simple|clean|production|minimal|readable|accessible))\b"
);
static_regex!(CODE_BLOCK, r"(?s)```.*?```");
static_regex!(INLINE_CODE, r"`[^`]+`");
static_regex!(
    EXAMPLE_1,
    r"(?i)\b(for\s+example|e\.g\.|such\s+as|like\s+this|here'?s?\s+an?\s+example)"
);
static_regex!(
    EXAMPLE_2,
    r"(?i)\b(sample|example)\s*(input|output|response|data)"
);
static_regex!(CONTEXT_HEADERS, r"(?m)^#{1,4}\s+.+");

static_regex!(NUMBERED_LIST, r"(?m)^\s*\d+[.)]\s+");
static_regex!(BULLET_LIST, r"(?m)^\s*[-*]\s+");
static_regex!(
    STEP_PATTERN,
    r"(?i)\b(step\s+\d|first[,:]|second[,:]|third[,:]|then[,:]|next[,:]|finally[,:]|after\s+that|lastly)\b"
);
static_regex!(SECTION_HEADERS, r"(?m)^#{1,4}\s+.+");
static_regex!(MULTI_SENTENCE, r"[.!?]\s+[A-Z]");
static_regex!(
    CONJUNCTION_CHAIN,
    r"(?i)\b(and\s+then|and\s+also|and\s+make\s+sure|also\s+need|additionally|furthermore|moreover)\b"
);

static_regex!(
    REFINEMENT_1,
    r"(?i)\b(instead\s+of\s+.{3,}?,\s*(do|use|try|make))"
);
static_regex!(
    REFINEMENT_2,
    r"(?i)\b(keep\s+.{3,}?\s+but\s+(change|modify|update|replace|remove))"
);
static_regex!(REFINEMENT_3, r"(?i)\b(change\s+.{3,}?\s+to\b)");
static_regex!(REFINEMENT_4, r"(?i)\b(replace\s+.{3,}?\s+with\b)");
static_regex!(
    PRIOR_1,
    r"(?i)\b(in\s+your\s+(previous|last|earlier)\s+(response|answer|output|code|version))"
);
static_regex!(
    PRIOR_2,
    r"(?i)\b(the\s+(code|output|result|response)\s+(you|above|earlier))"
);
static_regex!(
    PRIOR_3,
    r"(?i)\b(that\s+(function|component|class|method|variable)\s+you\s+(wrote|created|generated))"
);
static_regex!(
    PRIOR_4,
    r"(?i)\b(from\s+(before|earlier|the\s+last\s+turn))"
);
static_regex!(
    TARGETED_1,
    r"(?i)\b(only\s+(change|modify|update|fix)\s+the)"
);
static_regex!(
    TARGETED_2,
    r"(?i)\b(just\s+(the|that)\s+(part|section|line|function|block))"
);
static_regex!(
    TARGETED_3,
    r"(?i)\b(leave\s+(everything|the\s+rest)\s+(else\s+)?(unchanged|as\s+is|alone))"
);
static_regex!(
    TARGETED_4,
    r"(?i)\b(don'?t\s+(touch|change|modify)\s+(the\s+rest|anything\s+else))"
);
static_regex!(
    WHOLESALE_1,
    r"(?i)\b(completely\s+redo|start\s+over|rewrite\s+(everything|the\s+whole|all\s+of\s+it))"
);
static_regex!(WHOLESALE_2, r"(?i)\b(scrap\s+(that|this|it)\s+and)");
static_regex!(WHOLESALE_3, r"(?i)\b(from\s+scratch)");
static_regex!(
    SPECIFIC_LINE_REF,
    r"(?i)\b(line\s+\d+|on\s+line\s+\d+|at\s+line\s+\d+)\b"
);
static_regex!(
    MODULAR_STRUCTURE,
    r"(?im)\b(first\s*[,:].*then|phase\s+\d|step\s+\d|\d+[.)]\s+)"
);
static_regex!(
    ITERATION_HOOKS,
    r"(?i)\b(i'?ll\s+iterate|start\s+with|initial\s+version|draft|v1|first\s+pass|let\s+me\s+know\s+what\s+to\s+improve|we\s+can\s+refine|we'?ll\s+adjust)\b"
);
static_regex!(
    TESTABLE_CRITERIA,
    r"(?i)\b(it\s+should\s+(pass|return|produce|output|handle)|verify\s+that|check\s+(if|that|whether)|assert\s+that|expect\s+it\s+to|must\s+(pass|return|produce|satisfy)|should\s+(fail|succeed|throw|log))\b"
);
static_regex!(
    CHANGE_FRIENDLY,
    r"(?i)\b(easy\s+to\s+modify|keep\s+it\s+modular|structure\s+for\s+updates|extensible|pluggable|configurable|swappable|loosely\s+coupled|easy\s+to\s+change|easy\s+to\s+extend)\b"
);

static_regex!(
    FILLER_WORDS,
    r"(?i)\b(just|really|very|quite|rather|basically|actually|literally|honestly|frankly|simply|merely|utterly|totally|absolutely|definitely|certainly|obviously|clearly|naturally|of\s+course)\b"
);
static_regex!(
    EXCESSIVE_POLITENESS,
    r"(?i)\b(please|thank\s+you|thanks|would\s+you\s+kindly|could\s+you\s+please|if\s+you\s+don'?t\s+mind|i'?d?\s+appreciate\s+it\s+if|would\s+you\s+be\s+so\s+kind|i\s+was\s+wondering\s+if\s+you\s+could)\b"
);
static_regex!(
    REDUNDANT_PHRASES,
    r"(?i)\b(in\s+order\s+to|at\s+this\s+point\s+in\s+time|due\s+to\s+the\s+fact\s+that|for\s+the\s+purpose\s+of|in\s+the\s+event\s+that|it\s+is\s+important\s+to\s+note\s+that|as\s+a\s+matter\s+of\s+fact|the\s+thing\s+is|what\s+i\s+mean\s+is|what\s+i'?m\s+trying\s+to\s+say\s+is|i\s+want\s+you\s+to|i\s+need\s+you\s+to|can\s+you|could\s+you)\b"
);
static_regex!(
    PREAMBLE_PATTERNS,
    r"(?i)^(hi|hello|hey|greetings|dear\s+ai|dear\s+assistant|i\s+have\s+a\s+question|i\s+was\s+wondering|i'?d?\s+like\s+to\s+ask)[,.:!]?\s*"
);

static_regex!(
    FORMAT_1,
    r"(?i)\b(in\s+json|as\s+json|json\s+format|json\s+object|json\s+array|json\s+schema)\b"
);
static_regex!(
    FORMAT_2,
    r"(?i)\b(as\s+a\s+table|in\s+tabular|markdown\s+table|csv\s+format)\b"
);
static_regex!(
    FORMAT_3,
    r"(?i)\b(in\s+markdown|as\s+markdown|markdown\s+format)\b"
);
static_regex!(
    FORMAT_4,
    r"(?i)\b(as\s+a\s+list|bulleted\s+list|numbered\s+list)\b"
);
static_regex!(FORMAT_5, r"(?i)\b(as\s+(a\s+)?yaml|in\s+yaml)\b");
static_regex!(
    FORMAT_6,
    r"(?i)\b(as\s+(a\s+)?typescript|as\s+(a\s+)?python|as\s+(a\s+)?code)\b"
);
static_regex!(FORMAT_7, r"(?i)\b(xml\s+format|as\s+xml)\b");
static_regex!(
    FORMAT_8,
    r"(?i)\b(output\s+as\s+a?\s*(single\s+)?\.\w+\s+file)\b"
);
static_regex!(
    FORMAT_9,
    r"(?i)\b(return\s+as|respond\s+with|give\s+me\s+a|generate\s+a|produce\s+a)\b"
);
static_regex!(
    FORMAT_10,
    r"(?i)\b(\.tsx|\.ts|\.py|\.js|\.sql|\.json|\.yaml|\.csv)\s+file\b"
);
static_regex!(
    LENGTH_1,
    r"(?i)\b(in\s+\d+\s+(sentences?|words?|lines?|paragraphs?|bullet\s+points?))\b"
);
static_regex!(
    LENGTH_2,
    r"(?i)\b(under\s+\d+\s+(words?|characters?|tokens?|lines?))\b"
);
static_regex!(
    LENGTH_3,
    r"(?i)\b(at\s+most\s+\d+|no\s+more\s+than\s+\d+|maximum\s+\d+|max\s+\d+)\b"
);
static_regex!(
    LENGTH_4,
    r"(?i)\b(keep\s+it\s+(short|brief|concise|under))\b"
);
static_regex!(
    LENGTH_5,
    r"(?i)\b(one[\s-]liner|single\s+sentence|tl;?dr)\b"
);
static_regex!(
    STRUCTURE_1,
    r"(?i)\b(with\s+(the\s+)?fields?|with\s+properties|with\s+columns?)\b"
);
static_regex!(
    STRUCTURE_2,
    r"(?i)\b(schema|interface|type\s+definition|data\s+model)\b"
);
static_regex!(
    STRUCTURE_3,
    r"(?i)\b(sections?:\s|include\s+(a\s+)?section|organized\s+(into|by))\b"
);
static_regex!(
    STRUCTURE_4,
    r"(?i)\b(header|footer|title|subtitle|heading)\b"
);
static_regex!(
    EXAMPLE_OUTPUT_1,
    r"(?i)\b(example\s+output|expected\s+output|should\s+look\s+like|output\s+example|sample\s+output)\b"
);
static_regex!(
    EXAMPLE_OUTPUT_2,
    r"(?i)\b(here'?s?\s+what\s+i\s+(want|expect|need))"
);
static_regex!(
    EXAMPLE_OUTPUT_3,
    r"(?i)\b(the\s+result\s+should\s+(be|look))"
);
static_regex!(
    EXAMPLE_OUTPUT_4,
    r"(?i)\b(include\s+(a\s+)?(brief\s+)?(usage\s+)?example)"
);
static_regex!(
    EXAMPLE_OUTPUT_5,
    r"(?i)\b(usage\s+example|example\s+usage|code\s+example)\b"
);
static_regex!(
    QUALITY_1,
    r"(?i)\b(production[\s-]ready|type[\s-]safe|well[\s-]tested|well[\s-]documented|with\s+error\s+handling|with\s+tests?|with\s+comments?|with\s+docs?|with\s+documentation)\b"
);
static_regex!(
    QUALITY_2,
    r"(?i)\b(idiomatic|best\s+practices?|clean\s+code|maintainable|readable|performant|optimized|efficient|secure|accessible)\b"
);
static_regex!(
    QUALITY_3,
    r"(?i)\b(no\s+(bugs?|errors?|warnings?)|handle\s+(edge\s+cases?|errors?))\b"
);
static_regex!(
    QUALITY_4,
    r"(?i)\b(proper\s+(types?|typing|typescript)|with\s+proper|correctly?\s+typed)\b"
);
static_regex!(
    QUALITY_5,
    r"(?i)\b(valid\s+\w+|compliant|compatible|backward[\s-]compatible)\b"
);
static_regex!(
    TONE_1,
    r"(?i)\b(formal|informal|casual|professional|technical|beginner[\s-]friendly|eli5|explain\s+like)\b"
);
static_regex!(TONE_2, r"(?i)\b(tone|voice|style|audience|written\s+for)\b");

const BACKGROUND_PATTERNS: [&LazyLock<Regex>; 8] = [
    &BACKGROUND_1,
    &BACKGROUND_2,
    &BACKGROUND_3,
    &BACKGROUND_4,
    &BACKGROUND_5,
    &BACKGROUND_6,
    &BACKGROUND_7,
    &BACKGROUND_8,
];
const CONSTRAINT_PATTERNS: [&LazyLock<Regex>; 7] = [
    &CONSTRAINT_1,
    &CONSTRAINT_2,
    &CONSTRAINT_3,
    &CONSTRAINT_4,
    &CONSTRAINT_5,
    &CONSTRAINT_6,
    &CONSTRAINT_7,
];
const EXAMPLE_PATTERNS: [&LazyLock<Regex>; 2] = [&EXAMPLE_1, &EXAMPLE_2];
const REFINEMENT_PATTERNS: [&LazyLock<Regex>; 4] =
    [&REFINEMENT_1, &REFINEMENT_2, &REFINEMENT_3, &REFINEMENT_4];
const PRIOR_PATTERNS: [&LazyLock<Regex>; 4] = [&PRIOR_1, &PRIOR_2, &PRIOR_3, &PRIOR_4];
const TARGETED_PATTERNS: [&LazyLock<Regex>; 4] =
    [&TARGETED_1, &TARGETED_2, &TARGETED_3, &TARGETED_4];
const WHOLESALE_PATTERNS: [&LazyLock<Regex>; 3] = [&WHOLESALE_1, &WHOLESALE_2, &WHOLESALE_3];
const FORMAT_PATTERNS: [&LazyLock<Regex>; 10] = [
    &FORMAT_1, &FORMAT_2, &FORMAT_3, &FORMAT_4, &FORMAT_5, &FORMAT_6, &FORMAT_7, &FORMAT_8,
    &FORMAT_9, &FORMAT_10,
];
const LENGTH_PATTERNS: [&LazyLock<Regex>; 5] =
    [&LENGTH_1, &LENGTH_2, &LENGTH_3, &LENGTH_4, &LENGTH_5];
const STRUCTURE_PATTERNS: [&LazyLock<Regex>; 4] =
    [&STRUCTURE_1, &STRUCTURE_2, &STRUCTURE_3, &STRUCTURE_4];
const EXAMPLE_OUTPUT_PATTERNS: [&LazyLock<Regex>; 5] = [
    &EXAMPLE_OUTPUT_1,
    &EXAMPLE_OUTPUT_2,
    &EXAMPLE_OUTPUT_3,
    &EXAMPLE_OUTPUT_4,
    &EXAMPLE_OUTPUT_5,
];
const QUALITY_PATTERNS: [&LazyLock<Regex>; 5] =
    [&QUALITY_1, &QUALITY_2, &QUALITY_3, &QUALITY_4, &QUALITY_5];
const TONE_PATTERNS: [&LazyLock<Regex>; 2] = [&TONE_1, &TONE_2];

fn analyze_specificity(prompt: &str) -> DimensionResult {
    let words = word_count(prompt);
    if words == 0 {
        return DimensionResult {
            score: 0,
            has_tips: true,
        };
    }

    let vague_count = count(&VAGUE_WORDS, prompt);
    let quantifier_count = count(&QUANTIFIERS, prompt);
    let technical_count = count(&TECHNICAL_TERMS, prompt);
    let named_entity_count = count(&NAMED_ENTITIES, prompt);
    let concrete_verb_count = count(&CONCRETE_VERBS, prompt);
    let file_ref_count = count(&FILE_REFERENCES, prompt);

    let base_score = match words {
        0..=3 => 10.0,
        4..=6 => 18.0,
        7..=10 => 25.0,
        _ => 35.0,
    };
    let vague_penalty = (vague_count as f64 / words as f64 * 200.0).min(30.0);
    let stuffing_penalty = if technical_count as f64 / words as f64 > 0.3 {
        20.0
    } else {
        0.0
    };
    let coherence_penalty = if !CONCRETE_VERBS.is_match(prompt)
        && !prompt.contains('?')
        && !ACTION_VERBS.is_match(prompt)
        && words > 3
    {
        20.0
    } else {
        0.0
    };
    let raw = base_score
        + (quantifier_count.min(5) * 5).min(15) as f64
        + (technical_count.min(5) * 4).min(15) as f64
        + (named_entity_count * 3).min(10) as f64
        + (concrete_verb_count.min(5) * 3).min(15) as f64
        + (file_ref_count * 5).min(10) as f64
        - vague_penalty
        - stuffing_penalty
        - coherence_penalty;
    let raw = if words < 10 { raw.min(50.0) } else { raw };
    let has_tips = vague_count > 2
        || quantifier_count == 0
        || (technical_count == 0 && words > 10)
        || (file_ref_count == 0 && words > 15)
        || concrete_verb_count == 0;

    DimensionResult {
        score: clamp(raw),
        has_tips,
    }
}

fn analyze_context_engineering(prompt: &str, multiline_prompt: &str) -> DimensionResult {
    let words = word_count(prompt);
    if words == 0 {
        return DimensionResult {
            score: 0,
            has_tips: true,
        };
    }

    let background_matches = BACKGROUND_PATTERNS
        .iter()
        .enumerate()
        .filter(|(index, regex)| {
            regex.is_match(if *index == 3 {
                multiline_prompt
            } else {
                prompt
            })
        })
        .count();
    let constraint_matches = matched_count(&CONSTRAINT_PATTERNS, prompt);
    let role = ROLE_ASSIGNMENT.is_match(prompt);
    let code_blocks = count(&CODE_BLOCK, prompt);
    let inline_code = count(&INLINE_CODE, prompt);
    let example_matches = matched_count(&EXAMPLE_PATTERNS, prompt);
    let mut signals = background_matches.min(2) as f64 + constraint_matches.min(2) as f64;
    if role {
        signals += 1.0;
    }
    if code_blocks > 0 {
        signals += 1.0;
    }
    if inline_code > 0 {
        signals += 0.5;
    }
    if example_matches > 0 {
        signals += 1.0;
    }
    if count(&CONTEXT_HEADERS, multiline_prompt) >= 2 {
        signals += 1.0;
    }
    if words > 50 && signals >= 2.0 {
        signals += 0.5;
    }
    if words > 100 && signals >= 3.0 {
        signals += 0.5;
    }

    let score = if words < 5 && signals == 0.0 {
        20
    } else if words < 15 && signals == 0.0 {
        35
    } else if words > 30 && signals == 0.0 {
        15
    } else {
        clamp((signals / 8.0).min(1.0) * 90.0 + if words > 20 { 10.0 } else { 0.0 })
    };
    let has_tips = (background_matches == 0 && words > 15)
        || (!role && words > 10)
        || (constraint_matches == 0 && words > 15)
        || (code_blocks == 0 && inline_code == 0 && words > 20)
        || (example_matches == 0 && words > 20);

    DimensionResult { score, has_tips }
}

fn analyze_task_decomposition(prompt: &str, multiline_prompt: &str) -> DimensionResult {
    let words = word_count(prompt);
    if words == 0 {
        return DimensionResult {
            score: 0,
            has_tips: true,
        };
    }
    if words < 15 {
        return DimensionResult {
            score: if SHORT_ACTION_VERBS.is_match(prompt) || prompt.contains('?') {
                50
            } else {
                30
            },
            has_tips: true,
        };
    }

    let numbered_items = count(&NUMBERED_LIST, multiline_prompt);
    let bullet_items = count(&BULLET_LIST, multiline_prompt);
    let step_phrases = count(&STEP_PATTERN, prompt);
    let headers = count(&SECTION_HEADERS, multiline_prompt);
    let sentences = count(&MULTI_SENTENCE, prompt) + 1;
    let conjunction_chains = count(&CONJUNCTION_CHAIN, prompt);
    let structure_score = (numbered_items * 8).min(30)
        + (bullet_items * 5).min(20)
        + (step_phrases * 6).min(20)
        + (headers * 8).min(15);
    let is_long_unstructured =
        words > 60 && numbered_items == 0 && bullet_items == 0 && step_phrases == 0 && headers == 0;
    let rambling_penalty = if is_long_unstructured {
        ((words - 60) as f64 * 0.3).min(30.0)
    } else {
        0.0
    };
    let chain_penalty = (conjunction_chains * 5).min(15) as f64;
    let multi_task_penalty = if sentences > 4 && structure_score < 10 {
        10.0
    } else {
        0.0
    };
    let sentence_bonus = ((sentences.saturating_sub(1)) * 5).min(15) as f64;
    let score = clamp(
        30.0 + structure_score as f64 + sentence_bonus
            - rambling_penalty
            - chain_penalty
            - multi_task_penalty,
    );
    // The TypeScript implementation pushes two additional tips for the same
    // `numbered_items == 0 && words > 30` condition. Recommendation selection
    // needs only the equivalent presence bit, so the redundant predicates are
    // collapsed here.
    let has_tips = (numbered_items == 0 && words > 30)
        || conjunction_chains > 2
        || (headers == 0 && words > 100);

    DimensionResult { score, has_tips }
}

fn analyze_iteration_quality(prompt: &str, multiline_prompt: &str) -> DimensionResult {
    let words = word_count(prompt);
    if words == 0 {
        return DimensionResult {
            score: 0,
            has_tips: true,
        };
    }

    let has_refinement = any(&REFINEMENT_PATTERNS, prompt);
    let has_prior_ref = any(&PRIOR_PATTERNS, prompt);
    let has_targeted_edit = any(&TARGETED_PATTERNS, prompt);
    let has_wholesale_rewrite = any(&WHOLESALE_PATTERNS, prompt);
    let has_line_ref = SPECIFIC_LINE_REF.is_match(prompt);
    let is_refinement =
        has_refinement || has_prior_ref || has_targeted_edit || has_wholesale_rewrite;

    if !is_refinement {
        let has_modular_structure = MODULAR_STRUCTURE.is_match(multiline_prompt)
            || count(&NUMBERED_LIST, multiline_prompt) >= 2;
        let has_iteration_hooks = ITERATION_HOOKS.is_match(prompt);
        let has_testable_criteria = TESTABLE_CRITERIA.is_match(prompt);
        let sub_task_count =
            count(&BULLET_LIST, multiline_prompt) + count(&NUMBERED_LIST, multiline_prompt);
        let has_change_friendly = CHANGE_FRIENDLY.is_match(prompt);
        let mut readiness_score = 35;
        if has_modular_structure {
            readiness_score += 10;
        }
        if has_iteration_hooks {
            readiness_score += 10;
        }
        if has_testable_criteria {
            readiness_score += 10;
        }
        if sub_task_count >= 3 {
            readiness_score += 8;
        }
        if has_change_friendly {
            readiness_score += 7;
        }
        return DimensionResult {
            score: readiness_score.min(70),
            has_tips: !has_modular_structure
                || !has_iteration_hooks
                || !has_testable_criteria
                || !has_change_friendly,
        };
    }

    let mut signal_score: i32 = 0;
    if has_refinement {
        signal_score += 20;
    }
    if has_prior_ref {
        signal_score += 15;
    }
    if has_targeted_edit {
        signal_score += 25;
    }
    if has_line_ref {
        signal_score += 15;
    }
    if has_wholesale_rewrite && !has_targeted_edit {
        signal_score -= 10;
    }
    let has_tips = !has_targeted_edit
        || !has_prior_ref
        || has_wholesale_rewrite
        || !has_line_ref
        || !has_refinement;

    DimensionResult {
        score: clamp(f64::from(35 + signal_score)),
        has_tips,
    }
}

fn analyze_token_efficiency(prompt: &str) -> DimensionResult {
    let words = word_count(prompt);
    if words == 0 {
        return DimensionResult {
            score: 0,
            has_tips: true,
        };
    }
    if words < 5 {
        return DimensionResult {
            score: if SHORT_ACTION_VERBS.is_match(prompt) || prompt.contains('?') {
                75
            } else {
                20
            },
            has_tips: true,
        };
    }

    let filler_count = count(&FILLER_WORDS, prompt);
    let politeness_count = count(&EXCESSIVE_POLITENESS, prompt);
    let redundant_count = count(&REDUNDANT_PHRASES, prompt);
    let has_preamble = PREAMBLE_PATTERNS.is_match(prompt);
    let repetitions = repeated_phrase_count(prompt);
    let filler_penalty = (filler_count as f64 / words as f64 * 250.0).min(25.0);
    let politeness_penalty = (politeness_count * 5).min(15) as f64;
    let redundant_penalty = (redundant_count * 7).min(20) as f64;
    let preamble_penalty = if has_preamble { 5.0 } else { 0.0 };
    let repetition_penalty = (repetitions * 5).min(10) as f64;
    let code_bonus = (count(&CODE_BLOCK, prompt) * 5).min(10) as f64;

    DimensionResult {
        score: clamp(
            75.0 + code_bonus
                - filler_penalty
                - politeness_penalty
                - redundant_penalty
                - preamble_penalty
                - repetition_penalty,
        ),
        has_tips: filler_count > 2
            || politeness_count > 1
            || redundant_count > 0
            || has_preamble
            || repetitions > 0,
    }
}

/// Counts the first two non-overlapping JavaScript-style repeated-phrase
/// matches. Two are sufficient because the canonical penalty caps at 10.
fn repeated_phrase_count(prompt: &str) -> usize {
    repeated_phrase_count_with_candidate_checks(prompt).0
}

fn repeated_phrase_count_with_candidate_checks(prompt: &str) -> (usize, usize) {
    const MINIMUM_PHRASE_UNITS: usize = 10;

    // UTF-16 is required because non-u JavaScript regex quantifiers and
    // backreferences operate on code units. This full-prompt scratch buffer is
    // wiped before release.
    let mut units = Zeroizing::new(Vec::with_capacity(prompt.len()));
    units.extend(prompt.encode_utf16());
    let mut count = 0;
    let mut cursor = 0;
    let mut candidate_checks = 0;
    while cursor + MINIMUM_PHRASE_UNITS * 2 <= units.len() && count < 2 {
        let segment_end = units[cursor..]
            .iter()
            .position(|unit| matches!(*unit, 0x000A | 0x000D | 0x2028 | 0x2029))
            .map_or(units.len(), |offset| cursor + offset);
        let mut prefix_positions: HashMap<u64, Vec<usize>> = HashMap::new();
        if segment_end >= cursor + MINIMUM_PHRASE_UNITS {
            for start in cursor..=segment_end - MINIMUM_PHRASE_UNITS {
                prefix_positions
                    .entry(repetition_prefix_hash(
                        &units[start..start + MINIMUM_PHRASE_UNITS],
                    ))
                    .or_default()
                    .push(start);
            }
        }
        let mut matched = None;
        'starts: for start in cursor..segment_end.saturating_sub(19) {
            let key = repetition_prefix_hash(&units[start..start + MINIMUM_PHRASE_UNITS]);
            let Some(positions) = prefix_positions.get(&key) else {
                continue;
            };
            for second_start in positions
                .iter()
                .copied()
                .skip_while(|value| *value < start + MINIMUM_PHRASE_UNITS)
            {
                let length = second_start - start;
                if length > (segment_end - start) / 2 {
                    break;
                }
                candidate_checks += 1;
                if units[start..second_start] == units[second_start..second_start + length] {
                    let mut end = second_start + length;
                    while end + length <= segment_end
                        && units[start..start + length] == units[end..end + length]
                    {
                        end += length;
                    }
                    matched = Some(end);
                    break 'starts;
                }
            }
        }
        if let Some(end) = matched {
            count += 1;
            cursor = end;
        } else if segment_end < units.len() {
            cursor = segment_end + 1;
        } else {
            break;
        }
    }
    (count, candidate_checks)
}

fn repetition_prefix_hash(units: &[u16]) -> u64 {
    units.iter().fold(0xcbf2_9ce4_8422_2325, |hash, unit| {
        (hash ^ u64::from(*unit)).wrapping_mul(0x0000_0100_0000_01b3)
    })
}

fn analyze_output_specification(prompt: &str) -> DimensionResult {
    let words = word_count(prompt);
    if words == 0 {
        return DimensionResult {
            score: 0,
            has_tips: true,
        };
    }

    let has_format = any(&FORMAT_PATTERNS, prompt);
    let has_length = any(&LENGTH_PATTERNS, prompt);
    let has_structure = any(&STRUCTURE_PATTERNS, prompt);
    let has_example = any(&EXAMPLE_OUTPUT_PATTERNS, prompt);
    let has_quality = any(&QUALITY_PATTERNS, prompt);
    let has_tone = any(&TONE_PATTERNS, prompt);
    let has_code_fence = CODE_BLOCK.is_match(prompt);
    let mut signals = 0.0;
    if has_format {
        signals += 1.5;
    }
    if has_length {
        signals += 1.0;
    }
    if has_structure {
        signals += 1.0;
    }
    if has_example {
        signals += 1.5;
    }
    if has_quality {
        signals += 1.0;
    }
    if has_tone {
        signals += 0.5;
    }
    if has_code_fence && has_example {
        signals += 0.5;
    }
    let score = if words < 5 && signals == 0.0 {
        20
    } else if words < 10 && signals == 0.0 {
        30
    } else if words > 30 && signals == 0.0 {
        10
    } else {
        clamp(15.0 + (signals / 7.0_f64).min(1.0) * 80.0)
    };
    let has_tips = (!has_format && words > 10)
        || (!has_length && words > 15)
        || (!has_structure && words > 15)
        || (!has_example && words > 15)
        || (!has_quality && words > 20)
        || (!has_tone && words > 20);

    DimensionResult { score, has_tips }
}

#[cfg(test)]
mod tests {
    use serde::Deserialize;

    use super::*;

    #[derive(Debug, Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct GoldenFixture {
        schema_version: String,
        engine_version: String,
        rubric_version: String,
        data_policy: String,
        cases: Vec<GoldenCase>,
    }

    #[derive(Debug, Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct GoldenCase {
        id: String,
        prompt: String,
        utf8_bytes: usize,
        overall: u8,
        dimensions: GoldenDimensions,
        quick_tip_id: String,
    }

    #[derive(Debug, Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct GoldenDimensions {
        specificity: u8,
        context_engineering: u8,
        task_decomposition: u8,
        iteration_quality: u8,
        token_efficiency: u8,
        output_specification: u8,
    }

    #[test]
    fn matches_checked_in_typescript_golden_corpus() {
        let fixture: GoldenFixture = serde_json::from_str(include_str!(
            "../../../fixtures/everywhere/scoring-golden-v1.json"
        ))
        .expect("checked-in synthetic scoring fixture must deserialize");

        assert_eq!(fixture.schema_version, "scoring-golden.1");
        assert_eq!(fixture.engine_version, CANONICAL_AES_ENGINE_VERSION_V1);
        assert_eq!(fixture.rubric_version, CANONICAL_AES_RUBRIC_VERSION_V1);
        assert_eq!(fixture.data_policy, "synthetic_non_user_prompts_only");
        assert!(!fixture.cases.is_empty());

        for case in fixture.cases {
            let actual = CanonicalAesScorerV1
                .score(&case.prompt)
                .expect("golden prompts are within the local input limit");
            assert_eq!(case.prompt.len(), case.utf8_bytes, "{} byte count", case.id);
            assert_eq!(actual.overall, case.overall, "{} overall", case.id);
            assert_eq!(
                actual.dimensions,
                CanonicalAesDimensionsV1 {
                    specificity: case.dimensions.specificity,
                    context_engineering: case.dimensions.context_engineering,
                    task_decomposition: case.dimensions.task_decomposition,
                    iteration_quality: case.dimensions.iteration_quality,
                    token_efficiency: case.dimensions.token_efficiency,
                    output_specification: case.dimensions.output_specification,
                },
                "{} dimensions",
                case.id
            );
            assert_eq!(
                actual.recommendation_template_id, case.quick_tip_id,
                "{} recommendation",
                case.id
            );
        }
    }

    #[test]
    fn repetition_detector_matches_non_overlapping_javascript_shape() {
        assert_eq!(repeated_phrase_count("abcdefghijabcdefghij"), 1);
        assert_eq!(
            repeated_phrase_count("abcdefghijabcdefghij klmnopqrstklmnopqrst"),
            2
        );
        assert_eq!(repeated_phrase_count("abcdefghij\nabcdefghij"), 0);
    }

    #[test]
    fn repetition_detector_has_bounded_candidate_work_at_the_input_limit() {
        let repeated = "abcdefghij".repeat(MAX_PROMPT_BYTES / 10);
        let (matches, repeated_checks) = repeated_phrase_count_with_candidate_checks(&repeated);
        assert_eq!(matches, 1);
        assert_eq!(repeated_checks, 1);

        let mut state = 0x1234_5678_u32;
        let varied: String = (0..MAX_PROMPT_BYTES)
            .map(|_| {
                state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                char::from(b'!' + ((state >> 24) % 90) as u8)
            })
            .collect();
        let (_, varied_checks) = repeated_phrase_count_with_candidate_checks(&varied);
        assert!(varied_checks < MAX_PROMPT_BYTES);
    }

    #[test]
    fn public_scorer_rejects_oversize_without_echoing_content() {
        let prompt = "private".repeat(MAX_PROMPT_BYTES / 7 + 1);
        let error = CanonicalAesScorerV1.score(&prompt).unwrap_err();
        assert_eq!(error, CanonicalAesScoreError::PromptTooLarge);
        assert_eq!(
            error.to_string(),
            "canonical AES prompt exceeds the local input limit"
        );
        assert!(!error.to_string().contains(&prompt));
    }

    #[test]
    fn word_count_uses_ecmascript_whitespace_not_rusts_broader_set() {
        assert_eq!(word_count("one\u{00A0}two\u{FEFF}three"), 3);
        assert_eq!(word_count("one\u{0085}two"), 1);
    }
}
