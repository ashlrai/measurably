/**
 * @measurably/sdk — Templates endpoints.
 *
 * Covers:
 *   GET  /api/templates
 *   POST /api/templates
 *   GET  /api/templates/:id
 *   GET  /api/templates/marketplace
 *   GET  /api/templates/search
 *   POST /api/templates/publish
 *   POST /api/templates/rate
 */

import { MeasurablyHttpClient } from "../client.js";
import {
  TemplatesListResponse,
  TemplatesListQuery,
  CreateTemplateRequest,
  CreateTemplateResponse,
  PromptTemplate,
  MeasurablyApiError,
} from "../types.js";

/**
 * Templates endpoints.
 */
export class TemplatesEndpoints {
  constructor(private readonly http: MeasurablyHttpClient) {}

  /**
   * List public prompt templates with optional filters.
   *
   * @param query - Filters: trending, category, tags, public, sort, page, limit
   * @returns Paginated list of templates
   *
   * @example
   * ```ts
   * const { templates } = await client.templates.list({ category: "coding", sort: "popular" });
   * ```
   */
  async list(query?: TemplatesListQuery): Promise<TemplatesListResponse> {
    const params: Record<string, string | number | boolean | undefined> = {};
    if (query?.trending !== undefined) params.trending = query.trending;
    if (query?.category) params.category = query.category;
    if (query?.tags?.length) params.tags = query.tags.join(",");
    if (query?.public !== undefined) params.public = query.public;
    if (query?.sort) params.sort = query.sort;
    if (query?.page !== undefined) params.page = query.page;
    if (query?.limit !== undefined) params.limit = query.limit;
    return this.http.get<TemplatesListResponse>("/api/templates", params);
  }

  /**
   * Fetch a single template by ID.
   *
   * @param id - Template UUID
   * @returns The template record
   *
   * @throws MeasurablyApiError(404) if the template does not exist
   *
   * @example
   * ```ts
   * const template = await client.templates.get("tmpl_abc123");
   * ```
   */
  async get(id: string): Promise<PromptTemplate> {
    if (!id?.trim()) {
      throw new MeasurablyApiError(400, "validation_error", "Template ID is required");
    }
    return this.http.get<PromptTemplate>(`/api/templates/${encodeURIComponent(id)}`);
  }

  /**
   * Create a new prompt template from a scored prompt.
   *
   * The server will auto-score the raw_prompt and generate dimension-based
   * tags in addition to any tags you provide.
   *
   * @param req - Template creation body
   * @returns The created template record
   *
   * @example
   * ```ts
   * const { template } = await client.templates.create({
   *   name: "TypeScript Refactor Helper",
   *   raw_prompt: "You are a TypeScript expert...",
   *   category: "coding",
   * });
   * ```
   */
  async create(req: CreateTemplateRequest): Promise<CreateTemplateResponse> {
    if (!req.name?.trim()) {
      throw new MeasurablyApiError(400, "validation_error", "Template name is required");
    }
    if (!req.raw_prompt?.trim()) {
      throw new MeasurablyApiError(400, "validation_error", "raw_prompt is required");
    }
    return this.http.post<CreateTemplateResponse>("/api/templates", req);
  }

  /**
   * Fetch trending and top-rated templates from the marketplace.
   *
   * @param query - Optional filters for the marketplace view
   * @returns Paginated marketplace templates
   *
   * @example
   * ```ts
   * const { templates } = await client.templates.getMarketplace({ limit: 20 });
   * ```
   */
  async getMarketplace(
    query?: TemplatesListQuery
  ): Promise<TemplatesListResponse> {
    const params: Record<string, string | number | boolean | undefined> = {};
    if (query?.category) params.category = query.category;
    if (query?.tags?.length) params.tags = query.tags.join(",");
    if (query?.sort) params.sort = query.sort;
    if (query?.page !== undefined) params.page = query.page;
    if (query?.limit !== undefined) params.limit = query.limit;
    return this.http.get<TemplatesListResponse>("/api/templates/marketplace", params);
  }

  /**
   * Search templates by keyword.
   *
   * @param query - Search query string
   * @param options - Optional pagination and filter options
   * @returns Matching templates
   *
   * @example
   * ```ts
   * const { templates } = await client.templates.search("code review", { limit: 10 });
   * ```
   */
  async search(
    query: string,
    options?: { page?: number; limit?: number; category?: string }
  ): Promise<TemplatesListResponse> {
    const params: Record<string, string | number | boolean | undefined> = {
      q: query,
    };
    if (options?.page !== undefined) params.page = options.page;
    if (options?.limit !== undefined) params.limit = options.limit;
    if (options?.category) params.category = options.category;
    return this.http.get<TemplatesListResponse>("/api/templates/search", params);
  }

  /**
   * Publish a private template to the marketplace.
   *
   * @param templateId - UUID of the template to publish
   * @returns Updated template record
   *
   * @example
   * ```ts
   * const result = await client.templates.publish("tmpl_abc123");
   * ```
   */
  async publish(templateId: string): Promise<{ success: boolean; template: PromptTemplate }> {
    if (!templateId?.trim()) {
      throw new MeasurablyApiError(400, "validation_error", "Template ID is required");
    }
    return this.http.post("/api/templates/publish", { template_id: templateId });
  }

  /**
   * Rate a marketplace template.
   *
   * @param templateId - UUID of the template to rate
   * @param rating - Rating value (1–5)
   * @returns Updated rating stats
   *
   * @example
   * ```ts
   * await client.templates.rate("tmpl_abc123", 5);
   * ```
   */
  async rate(
    templateId: string,
    rating: 1 | 2 | 3 | 4 | 5
  ): Promise<{ success: boolean; newAvg: number; ratingCount: number }> {
    if (!templateId?.trim()) {
      throw new MeasurablyApiError(400, "validation_error", "Template ID is required");
    }
    if (rating < 1 || rating > 5) {
      throw new MeasurablyApiError(400, "validation_error", "Rating must be between 1 and 5");
    }
    return this.http.post("/api/templates/rate", {
      template_id: templateId,
      rating,
    });
  }
}
