-- Migration 008: Prompt templates marketplace, dimension duels, prompt improvements
-- Adds tables for new product features

-- ============================================================
-- Prompt Templates Marketplace
-- ============================================================
CREATE TABLE IF NOT EXISTS prompt_templates (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL,
  description text,
  template_text text NOT NULL,
  category text NOT NULL DEFAULT 'general',
  dimension_focus text,
  avg_aes integer DEFAULT 0,
  times_used integer DEFAULT 0,
  times_forked integer DEFAULT 0,
  is_premium boolean DEFAULT false,
  is_approved boolean DEFAULT true,
  tags text[] DEFAULT '{}',
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_prompt_templates_category ON prompt_templates(category);
CREATE INDEX IF NOT EXISTS idx_prompt_templates_avg_aes ON prompt_templates(avg_aes DESC);

-- ============================================================
-- Dimension Duels
-- ============================================================
CREATE TABLE IF NOT EXISTS dimension_duels (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  challenger_id uuid REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  opponent_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  dimension text NOT NULL,
  status text DEFAULT 'pending',
  invite_code text UNIQUE,
  challenger_score integer DEFAULT 0,
  challenger_prompts integer DEFAULT 0,
  opponent_score integer DEFAULT 0,
  opponent_prompts integer DEFAULT 0,
  winner_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  starts_at timestamptz,
  ends_at timestamptz,
  created_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dimension_duels_invite ON dimension_duels(invite_code);
CREATE INDEX IF NOT EXISTS idx_dimension_duels_status ON dimension_duels(status);

-- ============================================================
-- Prompt Improvements (A/B Testing History)
-- ============================================================
CREATE TABLE IF NOT EXISTS prompt_improvements (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  original_text text NOT NULL,
  improved_text text NOT NULL,
  original_score integer NOT NULL,
  improved_score integer NOT NULL,
  original_dimensions jsonb,
  improved_dimensions jsonb,
  dimension_explanations jsonb,
  created_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_prompt_improvements_user ON prompt_improvements(user_id, created_at DESC);

-- ============================================================
-- Row Level Security
-- ============================================================
ALTER TABLE prompt_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE dimension_duels ENABLE ROW LEVEL SECURITY;
ALTER TABLE prompt_improvements ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Anyone can read templates" ON prompt_templates FOR SELECT USING (true);
CREATE POLICY "Users can insert own templates" ON prompt_templates FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users can update own templates" ON prompt_templates FOR UPDATE USING (auth.uid() = user_id);
CREATE POLICY "Users can delete own templates" ON prompt_templates FOR DELETE USING (auth.uid() = user_id);

CREATE POLICY "Users can read own duels" ON dimension_duels FOR SELECT USING (auth.uid() = challenger_id OR auth.uid() = opponent_id);
CREATE POLICY "Users can create duels" ON dimension_duels FOR INSERT WITH CHECK (auth.uid() = challenger_id);
CREATE POLICY "Participants can update duels" ON dimension_duels FOR UPDATE USING (auth.uid() = challenger_id OR auth.uid() = opponent_id);

CREATE POLICY "Users can manage own improvements" ON prompt_improvements FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users can insert own improvements" ON prompt_improvements FOR INSERT WITH CHECK (auth.uid() = user_id);
