/**
 * Minimal fetch client for shared ai-core-service (Phase 1 LLM generate).
 * Enabled when AI_CORE_API_KEY is set and a gateway base resolves from
 * AI_CORE_URL or AI_CORE_MGMT_URL (explicit URL wins) — dual-path cutover.
 */

export type AiCoreLlmMessage = {
  role: 'user' | 'assistant' | 'model' | 'system';
  content: string;
};

export type AiCoreGenerateOptions = {
  system?: string;
  mode?: 'answer' | 'light';
  temperature?: number;
  maxOutputTokens?: number;
  model?: string;
  timeoutMs?: number;
};

export type AiCoreGenerateResult = {
  text: string;
  model: string;
  provider: string;
};

export type AiCoreUrlParts = {
  url?: string | null;
  mgmtUrl?: string | null;
};

/** Explicit AI_CORE_URL wins; else `{AI_CORE_MGMT_URL}/v1/core/gateway`. */
export function resolveAiCoreGatewayUrl(parts: AiCoreUrlParts): string {
  const explicit = (parts.url ?? '').trim().replace(/\/+$/, '');
  if (explicit) return explicit;
  const mgmt = (parts.mgmtUrl ?? '').trim().replace(/\/+$/, '');
  if (!mgmt) return '';
  return `${mgmt}/v1/core/gateway`;
}

export function aiCoreEnabled(
  url?: string | null,
  apiKey?: string | null,
  mgmtUrl?: string | null,
): boolean {
  return Boolean(resolveAiCoreGatewayUrl({ url, mgmtUrl }) && (apiKey ?? '').trim());
}

export class AiCoreClient {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
  ) {}

  private root(): string {
    return this.baseUrl.replace(/\/+$/, '');
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    return {
      'X-API-Key': this.apiKey,
      'Content-Type': 'application/json',
      ...extra,
    };
  }

  async health(): Promise<{ status: string }> {
    const res = await fetch(`${this.root()}/health`, {
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) throw new Error(`ai-core health ${res.status}`);
    return (await res.json()) as { status: string };
  }

  async generate(
    messages: AiCoreLlmMessage[],
    opts: AiCoreGenerateOptions = {},
  ): Promise<AiCoreGenerateResult> {
    const res = await fetch(`${this.root()}/v1/llm/generate`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({
        messages,
        system: opts.system,
        mode: opts.mode ?? 'answer',
        temperature: opts.temperature ?? 0.2,
        maxOutputTokens: opts.maxOutputTokens ?? 1024,
        model: opts.model,
      }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`ai-core generate ${res.status}: ${body.slice(0, 200)}`);
    }
    return (await res.json()) as AiCoreGenerateResult;
  }
}

export function createAiCoreClient(url: string, apiKey: string): AiCoreClient {
  return new AiCoreClient(url.trim(), apiKey.trim());
}

/** Build a client from config; null when cutover flag is off. */
export function createAiCoreClientFromConfig(cfg: {
  aiCoreUrl: string;
  aiCoreMgmtUrl: string;
  aiCoreApiKey: string;
}): AiCoreClient | null {
  const base = resolveAiCoreGatewayUrl({ url: cfg.aiCoreUrl, mgmtUrl: cfg.aiCoreMgmtUrl });
  const key = (cfg.aiCoreApiKey ?? '').trim();
  if (!base || !key) return null;
  return createAiCoreClient(base, key);
}
