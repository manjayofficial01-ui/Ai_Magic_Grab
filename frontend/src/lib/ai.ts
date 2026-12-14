import { getApiBaseUrl } from "@/lib/api";

export interface AIProviderInfo {
  id: string;
  label: string;
  defaultBaseUrl: string;
  chatStyle: string;
  keyRequired: boolean;
  note: string;
}

export type AIConnectionTest = {
  provider: string;
  ok: boolean;
  /** The step that failed: the base URL check, the model listing or the chat round trip. */
  step: "url" | "models" | "model" | "chat";
  models: string[];
  model?: string;
  reply: string;
  latencyMs: number;
  message: string;
};

export interface AIProviderSettings {
  activeProvider: string;
  providers: Record<string, {
    apiKey?: string;
    baseUrl?: string;
    model?: string;
    enabled?: boolean;
    configured?: boolean;
    keyRequired?: boolean;
  }>;
}

export interface SmartContext {
  summary: string;
  sections: string[];
  approxTokens: number;
}

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(`${getApiBaseUrl()}${path}`, init);
  if (!resp.ok) {
    let message = `Request failed (${resp.status})`;
    try {
      const data = await resp.json();
      if (typeof data?.detail === "string") message = data.detail;
    } catch {
      // Keep the status message.
    }
    throw new Error(message);
  }
  return (await resp.json()) as T;
}

export function listAIProviders(): Promise<{ providers: AIProviderInfo[] }> {
  return json("/api/ai/providers");
}

export function getAISettings(): Promise<AIProviderSettings> {
  return json("/api/ai/settings");
}

export function saveAISettings(payload: AIProviderSettings): Promise<AIProviderSettings> {
  return json("/api/ai/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function fetchAIModels(payload: {
  provider: string;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
}): Promise<{ provider: string; models: string[]; note: string }> {
  return json("/api/ai/models", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function testAIConnection(payload: {
  provider: string;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
}): Promise<AIConnectionTest> {
  return json("/api/ai/test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function buildSmartContext(payload: {
  projectId: string;
  selectedLayerIds?: string[];
  includeProject?: boolean;
  includeLayers?: boolean;
  includeSelection?: boolean;
  includeDetection?: boolean;
  includeSettings?: boolean;
  customNotes?: string;
}): Promise<SmartContext> {
  return json("/api/ai/smart-context", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function aiChat(payload: {
  messages: { role: string; content: string }[];
  provider?: string;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  projectId?: string;
  selectedLayerIds?: string[];
  context?: Record<string, unknown>;
  temperature?: number;
}): Promise<{ provider: string; model: string; reply: string }> {
  return json("/api/ai/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}
