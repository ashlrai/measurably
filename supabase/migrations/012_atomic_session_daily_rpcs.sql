-- Atomic session stats increment (replaces read-modify-write in /api/sync)
CREATE OR REPLACE FUNCTION increment_session_stats(
  p_session_id TEXT,
  p_user_id UUID,
  p_tool TEXT,
  p_score INT
)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
  INSERT INTO sessions (id, user_id, tool, prompt_count, avg_pes)
  VALUES (p_session_id, p_user_id, p_tool, 1, p_score)
  ON CONFLICT (id) DO UPDATE SET
    prompt_count = sessions.prompt_count + 1,
    avg_pes = ROUND(((sessions.avg_pes * sessions.prompt_count) + p_score)::NUMERIC / (sessions.prompt_count + 1));
END;
$$;

-- Atomic daily metrics increment (replaces read-modify-write in /api/sync)
CREATE OR REPLACE FUNCTION increment_daily_metrics(
  p_user_id UUID,
  p_date DATE,
  p_score INT,
  p_tokens INT,
  p_tool TEXT,
  p_dimensions JSONB
)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
  v_old_prompts INT;
  v_old_avg INT;
  v_old_tokens INT;
  v_old_tool_breakdown JSONB;
  v_old_dim_avgs JSONB;
  v_new_prompts INT;
  v_tb_entry JSONB;
  v_tb_count INT;
  v_dim_key TEXT;
  v_dim_val NUMERIC;
  v_old_dim_val NUMERIC;
BEGIN
  -- Ensure the row exists (race-safe: concurrent inserts won't conflict)
  INSERT INTO daily_metrics (user_id, date, total_prompts, avg_pes, total_tokens, tool_breakdown, dimension_averages)
  VALUES (
    p_user_id,
    p_date,
    0,  -- will be incremented below
    0,
    0,
    '{}'::JSONB,
    '{}'::JSONB
  )
  ON CONFLICT (user_id, date) DO NOTHING;

  -- Now lock and read the row (should exist after INSERT above)
  SELECT total_prompts, avg_pes, total_tokens, tool_breakdown, dimension_averages
  INTO v_old_prompts, v_old_avg, v_old_tokens, v_old_tool_breakdown, v_old_dim_avgs
  FROM daily_metrics
  WHERE user_id = p_user_id AND date = p_date
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'daily_metrics row not found for user_id=% date=%', p_user_id, p_date;
  END IF;

  v_new_prompts := v_old_prompts + 1;

  -- Update tool breakdown
  IF v_old_tool_breakdown IS NULL THEN
    v_old_tool_breakdown := '{}'::JSONB;
  END IF;

  v_tb_entry := v_old_tool_breakdown -> p_tool;
  IF v_tb_entry IS NULL THEN
    v_old_tool_breakdown := v_old_tool_breakdown || jsonb_build_object(p_tool, jsonb_build_object('count', 1, 'avg_pes', p_score));
  ELSE
    v_tb_count := (v_tb_entry ->> 'count')::INT + 1;
    v_old_tool_breakdown := v_old_tool_breakdown || jsonb_build_object(
      p_tool,
      jsonb_build_object(
        'count', v_tb_count,
        'avg_pes', ROUND((((v_tb_entry ->> 'avg_pes')::NUMERIC * (v_tb_count - 1)) + p_score) / v_tb_count)
      )
    );
  END IF;

  -- Update dimension averages
  IF v_old_dim_avgs IS NULL THEN
    v_old_dim_avgs := '{}'::JSONB;
  END IF;

  FOR v_dim_key, v_dim_val IN SELECT * FROM jsonb_each_text(p_dimensions) LOOP
    v_old_dim_val := (v_old_dim_avgs ->> v_dim_key)::NUMERIC;
    IF v_old_dim_val IS NULL THEN
      v_old_dim_avgs := v_old_dim_avgs || jsonb_build_object(v_dim_key, v_dim_val::INT);
    ELSE
      v_old_dim_avgs := v_old_dim_avgs || jsonb_build_object(
        v_dim_key,
        ROUND(((v_old_dim_val * v_old_prompts) + v_dim_val) / v_new_prompts)
      );
    END IF;
  END LOOP;

  -- Atomic update
  UPDATE daily_metrics SET
    total_prompts = v_new_prompts,
    avg_pes = ROUND(((v_old_avg::NUMERIC * v_old_prompts) + p_score) / v_new_prompts),
    total_tokens = v_old_tokens + p_tokens,
    tool_breakdown = v_old_tool_breakdown,
    dimension_averages = v_old_dim_avgs
  WHERE user_id = p_user_id AND date = p_date;
END;
$$;
