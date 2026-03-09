-- Add new AI tools to the interactions table constraint
ALTER TABLE interactions DROP CONSTRAINT IF EXISTS interactions_tool_check;
ALTER TABLE interactions ADD CONSTRAINT interactions_tool_check
  CHECK (tool IN ('chatgpt', 'claude', 'copilot', 'cursor', 'gemini', 'grok', 'deepseek', 'perplexity', 'other'));
