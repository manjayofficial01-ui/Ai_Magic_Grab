"use client";

import { useEffect, useRef, useState } from "react";
import { Bot, CheckCircle2, RefreshCw, Send, Sparkles, X } from "lucide-react";
import { trapDialogFocus } from "@/lib/dialogFocus";
import {
  aiChat,
  buildSmartContext,
  fetchAIModels,
  getAISettings,
  listAIProviders,
  saveAISettings,
  type AIProviderInfo,
  type AIProviderSettings,
  type SmartContext,
} from "@/lib/ai";
import { getBackendConfig } from "@/lib/api";

interface AiAssistantDialogProps {
  projectId: string;
  selectedLayerIds: string[];
  onClose: () => void;
}

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export function AiAssistantDialog({ projectId, selectedLayerIds, onClose }: AiAssistantDialogProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [providers, setProviders] = useState<AIProviderInfo[]>([]);
  const [settings, setSettings] = useState<AIProviderSettings | null>(null);
  const [activeProvider, setActiveProvider] = useState("openai");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const [context, setContext] = useState<SmartContext | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [includeLayers, setIncludeLayers] = useState(true);
  const [includeSelection, setIncludeSelection] = useState(true);
  const [includeDetection, setIncludeDetection] = useState(true);

  useEffect(() => {
    const release = dialogRef.current ? trapDialogFocus(dialogRef.current) : undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      release?.();
    };
  }, [onClose]);

  useEffect(() => {
    if (!getBackendConfig().enabled) {
      setError(
        "Browser-local mode: AI tools need the FastAPI backend. Set a backend URL in Preferences → Backend AI Providers, or use the desktop app."
      );
      return;
    }
    let cancelled = false;
    Promise.all([listAIProviders(), getAISettings()])
      .then(([providerData, settingsData]) => {
        if (cancelled) return;
        setProviders(providerData.providers);
        setSettings(settingsData);
        setActiveProvider(settingsData.activeProvider);
        const entry = settingsData.providers[settingsData.activeProvider];
        setBaseUrl(entry?.baseUrl || providerData.providers.find((p) => p.id === settingsData.activeProvider)?.defaultBaseUrl || "");
        setModel(entry?.model || "");
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Could not load AI settings."));
    return () => {
      cancelled = true;
    };
  }, []);

  const changeProvider = (id: string) => {
    setActiveProvider(id);
    const spec = providers.find((provider) => provider.id === id);
    setBaseUrl(settings?.providers[id]?.baseUrl || spec?.defaultBaseUrl || "");
    setModel(settings?.providers[id]?.model || "");
    setApiKey("");
    setModels([]);
  };

  const refreshModels = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await fetchAIModels({ provider: activeProvider, apiKey: apiKey || undefined, baseUrl, model: model || undefined });
      setModels(result.models);
      setNotice(result.note || `Found ${result.models.length} model(s).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not fetch models.");
    } finally {
      setBusy(false);
    }
  };

  const persist = async () => {
    setBusy(true);
    setError(null);
    try {
      const next: AIProviderSettings = {
        activeProvider,
        providers: {
          ...(settings?.providers || {}),
          [activeProvider]: {
            ...(settings?.providers[activeProvider] || {}),
            apiKey: apiKey || undefined,
            baseUrl,
            model,
            enabled: true,
          },
        },
      };
      setSettings(await saveAISettings(next));
      setNotice(`${providers.find((p) => p.id === activeProvider)?.label || "Provider"} saved.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save provider settings.");
    } finally {
      setBusy(false);
    }
  };

  const refreshContext = async () => {
    setBusy(true);
    setError(null);
    try {
      setContext(await buildSmartContext({
        projectId,
        selectedLayerIds,
        includeLayers,
        includeSelection,
        includeDetection,
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not build context.");
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    const text = input.trim();
    if (!text || busy) return;
    setInput("");
    setMessages((prev) => [...prev, { role: "user", content: text }]);
    setBusy(true);
    setError(null);
    try {
      const result = await aiChat({
        messages: [...messages, { role: "user", content: text }],
        provider: activeProvider,
        apiKey: apiKey || undefined,
        baseUrl,
        model: model || undefined,
        projectId,
        selectedLayerIds,
        context: { customNotes: "" },
      });
      setMessages((prev) => [...prev, { role: "assistant", content: result.reply }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "AI request failed.");
    } finally {
      setBusy(false);
    }
  };

  const spec = providers.find((provider) => provider.id === activeProvider);
  const fieldClass =
    "w-full min-h-9 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]";
  const labelClass = "mb-1 block text-[11px] font-medium uppercase tracking-wide text-[var(--text-secondary)]";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--scrim)] p-4" onMouseDown={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-assistant-title"
        onMouseDown={(event) => event.stopPropagation()}
        className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-overlay)] shadow-[var(--shadow-e3)]"
      >
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-3">
          <div className="flex items-center gap-2">
            <Bot className="h-5 w-5 text-[var(--accent-text)]" />
            <h2 id="ai-assistant-title" className="text-sm font-semibold">AI Assistant &amp; Smart Context</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close AI assistant" className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto md:grid-cols-[280px_1fr]">
          <div className="space-y-3 border-b border-[var(--border-subtle)] p-4 md:border-b-0 md:border-r">
            <div>
              <label className={labelClass} htmlFor="ai-provider">Provider</label>
              <select id="ai-provider" value={activeProvider} onChange={(event) => changeProvider(event.target.value)} className={fieldClass}>
                {providers.map((provider) => (
                  <option key={provider.id} value={provider.id}>{provider.label}</option>
                ))}
              </select>
              {spec ? <p className="mt-1 text-[11px] text-[var(--text-muted)]">{spec.note}</p> : null}
            </div>
            {spec?.keyRequired ? (
              <div>
                <label className={labelClass} htmlFor="ai-key">API key</label>
                <input
                  id="ai-key"
                  type="password"
                  autoComplete="off"
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                  placeholder={settings?.providers[activeProvider]?.configured ? "Saved key — leave blank to keep" : "sk-..."}
                  className={fieldClass}
                />
              </div>
            ) : null}
            <div>
              <label className={labelClass} htmlFor="ai-base">Base URL</label>
              <input id="ai-base" value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} placeholder="https://api.provider.com/v1" className={fieldClass} />
            </div>
            <div>
              <label className={labelClass} htmlFor="ai-model">Model</label>
              <input
                id="ai-model"
                list="ai-model-options"
                value={model}
                onChange={(event) => setModel(event.target.value)}
                placeholder="Choose a model"
                className={fieldClass}
              />
              <datalist id="ai-model-options">
                {models.map((item) => <option key={item} value={item} />)}
              </datalist>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => void refreshModels()} disabled={busy} className="inline-flex min-h-8 flex-1 items-center justify-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11px] font-semibold disabled:opacity-45">
                <RefreshCw className="h-3.5 w-3.5" /> Fetch models
              </button>
              <button type="button" onClick={() => void persist()} disabled={busy} className="inline-flex min-h-8 flex-1 items-center justify-center gap-1 rounded-md bg-[var(--accent)] px-2 text-[11px] font-semibold text-white disabled:opacity-45">
                <CheckCircle2 className="h-3.5 w-3.5" /> Save
              </button>
            </div>

            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
              <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                <Sparkles className="h-3.5 w-3.5 text-[var(--accent-text)]" /> Smart context
              </div>
              {[
                { label: "Layers", value: includeLayers, set: setIncludeLayers },
                { label: "Selection", value: includeSelection, set: setIncludeSelection },
                { label: "Detections", value: includeDetection, set: setIncludeDetection },
              ].map((item) => (
                <label key={item.label} className="flex items-center justify-between py-1 text-[11px] text-[var(--text-secondary)]">
                  {item.label}
                  <input type="checkbox" checked={item.value} onChange={(e) => item.set(e.target.checked)} className="h-3.5 w-3.5 accent-[var(--accent)]" />
                </label>
              ))}
              <button type="button" onClick={() => void refreshContext()} disabled={busy} className="mt-2 min-h-8 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[11px] font-semibold disabled:opacity-45">
                {context ? `Refresh context (~${context.approxTokens} tokens)` : "Build context"}
              </button>
              {context ? (
                <pre className="mt-2 max-h-28 overflow-auto whitespace-pre-wrap rounded bg-[var(--bg-panel)] p-2 text-[10px] leading-relaxed text-[var(--text-muted)]">{context.summary}</pre>
              ) : null}
            </div>
          </div>

          <div className="flex min-h-[360px] flex-col">
            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              {messages.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[var(--border-subtle)] p-6 text-center text-xs text-[var(--text-muted)]">
                  Ask about this design, request object names, or get copy suggestions. Smart context keeps the answer tied to the current layers.
                </div>
              ) : null}
              {messages.map((message, index) => (
                <div key={index} className={`max-w-[88%] rounded-lg px-3 py-2 text-xs leading-relaxed ${message.role === "user" ? "ml-auto bg-[var(--accent)] text-white" : "bg-[var(--bg-elevated)] text-[var(--text-primary)]"}`}>
                  {message.content}
                </div>
              ))}
              {busy ? <p className="text-[11px] text-[var(--text-muted)]">Working...</p> : null}
              {error ? <p role="alert" className="text-[11px] text-[var(--danger)]">{error}</p> : null}
              {notice ? <p role="status" className="text-[11px] text-[var(--success)]">{notice}</p> : null}
            </div>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void send();
              }}
              className="flex gap-2 border-t border-[var(--border-subtle)] p-3"
            >
              <input
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder="Ask about the current image..."
                aria-label="AI prompt"
                className="min-h-9 flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 text-xs"
              />
              <button type="submit" disabled={busy || !input.trim()} className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 text-xs font-semibold text-white disabled:opacity-45">
                <Send className="h-3.5 w-3.5" /> Send
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
