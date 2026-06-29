export type DimensionsJson = {
  specificity: number;
  contextEngineering: number;
  taskDecomposition: number;
  iterationQuality: number;
  tokenEfficiency: number;
  outputSpecification: number;
};

export type ToolBreakdown = Record<string, { count: number; avg_pes: number }>;
export type DimensionAverages = Record<string, number>;
export type ToolType =
  | 'chatgpt'
  | 'claude'
  | 'gemini'
  | 'grok'
  | 'deepseek'
  | 'perplexity'
  | 'github-copilot'
  | 'microsoft-copilot'
  | 'openai-codex'
  | 'other';
export type SubscriptionTier = 'free' | 'pro' | 'team' | 'enterprise';

export interface Database {
  public: {
    Tables: {
      users: {
        Row: {
          id: string;
          email: string;
          created_at: string;
          subscription_tier: SubscriptionTier;
          display_name: string | null;
          avatar_url: string | null;
        };
        Insert: {
          id: string;
          email: string;
          subscription_tier?: SubscriptionTier;
          display_name?: string | null;
          avatar_url?: string | null;
        };
        Update: {
          email?: string;
          subscription_tier?: SubscriptionTier;
          display_name?: string | null;
          avatar_url?: string | null;
        };
      };
      sessions: {
        Row: {
          id: string;
          user_id: string;
          tool: ToolType;
          started_at: string;
          ended_at: string | null;
          prompt_count: number;
          avg_pes: number;
        };
        Insert: {
          user_id: string;
          tool: ToolType;
          started_at?: string;
          ended_at?: string | null;
          prompt_count?: number;
          avg_pes?: number;
        };
        Update: {
          tool?: ToolType;
          started_at?: string;
          ended_at?: string | null;
          prompt_count?: number;
          avg_pes?: number;
        };
      };
      interactions: {
        Row: {
          id: string;
          session_id: string;
          user_id: string;
          timestamp: string;
          tool: string;
          prompt_score: number;
          token_count: number;
          dimensions_json: DimensionsJson;
          metadata: Record<string, unknown> | null;
          raw_prompt: string | null;
          scoring_method: string | null;
        };
        Insert: {
          session_id: string;
          user_id: string;
          tool: string;
          prompt_score: number;
          token_count?: number;
          dimensions_json: DimensionsJson;
          metadata?: Record<string, unknown> | null;
          raw_prompt?: string | null;
          scoring_method?: string | null;
        };
        Update: {
          tool?: string;
          prompt_score?: number;
          token_count?: number;
          dimensions_json?: DimensionsJson;
          metadata?: Record<string, unknown> | null;
        };
      };
      daily_metrics: {
        Row: {
          id: string;
          user_id: string;
          date: string;
          total_prompts: number;
          avg_pes: number;
          total_tokens: number;
          tool_breakdown: ToolBreakdown;
          dimension_averages: DimensionAverages;
        };
        Insert: {
          user_id: string;
          date: string;
          total_prompts?: number;
          avg_pes?: number;
          total_tokens?: number;
          tool_breakdown?: ToolBreakdown;
          dimension_averages?: DimensionAverages;
        };
        Update: {
          total_prompts?: number;
          avg_pes?: number;
          total_tokens?: number;
          tool_breakdown?: ToolBreakdown;
          dimension_averages?: DimensionAverages;
        };
      };
      improvement_trends: {
        Row: {
          id: string;
          user_id: string;
          week: string;
          pes_delta: number;
          top_improving_dimension: string;
          insight_text: string;
        };
        Insert: {
          user_id: string;
          week: string;
          pes_delta?: number;
          top_improving_dimension: string;
          insight_text: string;
        };
        Update: {
          pes_delta?: number;
          top_improving_dimension?: string;
          insight_text?: string;
        };
      };
      analytics_comparisons: {
        Row: {
          id: string;
          created_at: string;
          prompt_count: number;
          prompts: string[];
          overall_scores: number[];
          clusters: Record<string, unknown>[];
          duplicates_removed: number;
          user_id: string | null;
          request_ip: string | null;
        };
        Insert: {
          prompt_count: number;
          prompts: string[];
          overall_scores: number[];
          clusters?: Record<string, unknown>[];
          duplicates_removed?: number;
          user_id?: string | null;
          request_ip?: string | null;
        };
        Update: {
          clusters?: Record<string, unknown>[];
          duplicates_removed?: number;
          user_id?: string | null;
        };
      };
      coaching_feedback: {
        Row: {
          id: string;
          tip_id: string;
          user_id: string;
          action: 'accepted' | 'dismissed' | 'applied';
          created_at: string;
          applied_prompt_snapshot: string | null;
        };
        Insert: {
          tip_id: string;
          user_id: string;
          action: 'accepted' | 'dismissed' | 'applied';
          created_at?: string;
          applied_prompt_snapshot?: string | null;
        };
        Update: {
          action?: 'accepted' | 'dismissed' | 'applied';
          applied_prompt_snapshot?: string | null;
        };
      };
    };
  };
}
