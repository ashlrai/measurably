"use client";

import { useEffect, useState, useCallback } from "react";
import { useAuth } from "@/components/auth-provider";
import { createBrowserClient } from "@/lib/supabase/client";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface PersonalRecord {
  dimension: string;
  recordScore: number;
  setAt: string;
  tool: string | null;
  previousRecord: number | null;
}

export interface UsePersonalRecordsResult {
  records: PersonalRecord[];
  isLoading: boolean;
  isDemo: boolean;
}

// ---------------------------------------------------------------------------
// Mock data
// ---------------------------------------------------------------------------

const now = new Date();
const daysAgo = (d: number) => {
  const dt = new Date(now);
  dt.setDate(dt.getDate() - d);
  return dt.toISOString();
};

const MOCK_RECORDS: PersonalRecord[] = [
  { dimension: "Overall", recordScore: 89, setAt: daysAgo(2), tool: "claude", previousRecord: 82 },
  { dimension: "Specificity", recordScore: 94, setAt: daysAgo(1), tool: "chatgpt", previousRecord: 88 },
  { dimension: "Context Engineering", recordScore: 87, setAt: daysAgo(5), tool: "claude", previousRecord: 79 },
  { dimension: "Task Decomposition", recordScore: 82, setAt: daysAgo(12), tool: "gemini", previousRecord: 75 },
  { dimension: "Iteration Quality", recordScore: 78, setAt: daysAgo(8), tool: "claude", previousRecord: 71 },
  { dimension: "Token Efficiency", recordScore: 91, setAt: daysAgo(3), tool: "chatgpt", previousRecord: 85 },
  { dimension: "Output Specification", recordScore: 85, setAt: daysAgo(15), tool: null, previousRecord: 80 },
];

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export function usePersonalRecords(): UsePersonalRecordsResult {
  const { user } = useAuth();
  const [records, setRecords] = useState<PersonalRecord[]>(MOCK_RECORDS);
  const [isLoading, setIsLoading] = useState(true);
  const [isDemo, setIsDemo] = useState(true);

  const fetchRecords = useCallback(async () => {
    if (!user) return;

    try {
      const supabase = createBrowserClient();
      const { data, error } = await supabase
        .from("personal_records" as string)
        .select("*")
        .eq("user_id", user.id)
        .order("record_score", { ascending: false });

      if (error || !data || data.length === 0) {
        setIsDemo(true);
        setIsLoading(false);
        return;
      }

      const mapped: PersonalRecord[] = (data as Record<string, unknown>[]).map((row) => ({
        dimension: row.dimension as string,
        recordScore: row.record_score as number,
        setAt: row.set_at as string,
        tool: (row.tool as string) ?? null,
        previousRecord: (row.previous_record as number) ?? null,
      }));

      setRecords(mapped);
      setIsDemo(false);
    } catch (err) {
      console.error("Personal records fetch error:", err);
      setIsDemo(true);
    } finally {
      setIsLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      setIsLoading(false);
      return;
    }
    fetchRecords();
  }, [user, fetchRecords]);

  return { records, isLoading, isDemo };
}
