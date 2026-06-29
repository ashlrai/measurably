/**
 * @measurably/sdk — Import and export endpoints.
 *
 * Covers:
 *   POST /api/batch-import-prompts
 *   GET  /api/export
 *   GET  /api/sync
 *   POST /api/sync
 */

import { MeasurablyHttpClient } from "../client.js";
import {
  BatchImportRequest,
  BatchImportResponse,
  ExportQuery,
  MeasurablyApiError,
} from "../types.js";

const MAX_IMPORT_BATCH = 500;

/**
 * Import and export endpoints.
 */
export class ImportEndpoints {
  constructor(private readonly http: MeasurablyHttpClient) {}

  /**
   * Bulk-import prompts with optional retroactive scoring.
   *
   * Each prompt can include an optional timestamp (ISO string) and arbitrary
   * metadata. Retroactive scoring submits each prompt through the AI scorer
   * to populate dimension scores — this is slower but produces richer analytics.
   *
   * @param req - Array of import items and optional retroactive_scoring flag
   * @returns Count of imported and failed prompts
   *
   * @example
   * ```ts
   * const result = await client.import.bulkImport({
   *   prompts: [{ prompt: "Write a function that...", timestamp: "2026-01-15T10:00:00Z" }],
   *   retroactive_scoring: true,
   * });
   * console.log(`Imported: ${result.imported}, Failed: ${result.failed}`);
   * ```
   */
  async bulkImport(req: BatchImportRequest): Promise<BatchImportResponse> {
    if (!Array.isArray(req.prompts) || req.prompts.length === 0) {
      throw new MeasurablyApiError(
        400,
        "validation_error",
        "prompts array must not be empty"
      );
    }
    if (req.prompts.length > MAX_IMPORT_BATCH) {
      throw new MeasurablyApiError(
        400,
        "validation_error",
        `Maximum ${MAX_IMPORT_BATCH} prompts per import batch`
      );
    }
    return this.http.post<BatchImportResponse>(
      "/api/batch-import-prompts",
      req
    );
  }

  /**
   * Export the authenticated user's prompt history as JSON or CSV.
   *
   * Returns raw response text; the caller is responsible for parsing or
   * saving the file.
   *
   * @param query - Optional format ("json" | "csv") and date range
   * @returns Exported data as a string (JSON or CSV)
   *
   * @example
   * ```ts
   * const csv = await client.import.exportData({ format: "csv", startDate: "2026-01-01" });
   * fs.writeFileSync("export.csv", csv);
   * ```
   */
  async exportData(query?: ExportQuery): Promise<string> {
    const params: Record<string, string | undefined> = {};
    if (query?.format) params.format = query.format;
    if (query?.startDate) params.startDate = query.startDate;
    if (query?.endDate) params.endDate = query.endDate;
    // Export returns raw text (JSON or CSV), not parsed JSON
    return this.http.get<string>("/api/export", params);
  }

  /**
   * Sync prompt data (bidirectional).
   *
   * Used by the CLI and browser extension to push local prompt history
   * to the server and pull down any new server-side records.
   *
   * @param body - Sync payload (opaque, depends on CLI/extension protocol)
   * @returns Sync result with counts of pushed/pulled records
   *
   * @example
   * ```ts
   * const syncResult = await client.import.sync({ localPrompts: [...] });
   * ```
   */
  async sync(body?: Record<string, unknown>): Promise<{ pushed: number; pulled: number }> {
    return this.http.post("/api/sync", body ?? {});
  }
}
