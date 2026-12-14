"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Eye,
  EyeOff,
  RefreshCw,
  Send,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import { trapDialogFocus } from "@/lib/dialogFocus";
import {
  aiChat,
  buildSmartContext,
  fetchAIModels,
  getAISettings,
  listAIProviders,
  saveAISettings,
  testAIConnection,
  type AIConnectionTest,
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

type ProviderEntry = AIProviderSettings["providers"][string];

/** Server-side fields that describe a saved entry but must not be written back. */
function toWritableEntry(entry: ProviderEntry, typedKey: string): ProviderEntry {
  const { configured: _configured, keyRequired: _keyRequired, ...rest } = entry;
  void _configured;
  void _keyRequired;
  // An untouched key arrives here as the mask. Only a key typed in this session
  // may be stored; everything else is left for the server to keep as is.
  const { apiKey: _masked, ...withoutKey } = rest;
  void _masked;
  return typedKey ? { ...withoutKey, apiKey: typedKey } : withoutKey;
}

/** Wait before contacting a server while the user is still typing a URL or key. */
const AUTO_FETCH_DELAY_MS = 800;

export function AiAssistantDialog({ projectId, selectedLayerIds, onClose }: AiAssistantDialogProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [providers, setProviders] = useState<AIProviderInfo[]>([]);
  const [settings, setSettings] = useState<AIProviderSettings | null>(null);
  const [activeProvider, setActiveProvider] = useState("openai");
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const [context, setContext] = useState<SmartContext | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<AIConnectionTest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [includeLayers, setIncludeLayers] = useState(true);
  const [includeSelection, setIncludeSelection] = useState(true);
  const [includeDetection, setIncludeDetection] = useState(true);
  /** One request per input state: a slow answer never overwrites a newer one. */
  const fetchSeq = useRef(0);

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
        const spec = providerData.providers.find((p) => p.id === settingsData.activeProvider);
        setBaseUrl(entry?.baseUrl || spec?.defaultBaseUrl || "");
        setModel(entry?.model || "");
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Could not load AI settings."));
    return () => {
      cancelled = true;
    };
  }, []);

  const changeProvider = (id: string) => {
    const spec = providers.find((provider) => provider.id === id);
    setActiveProvider(id);
    setBaseUrl(settings?.providers[id]?.baseUrl || spec?.defaultBaseUrl || "");
    setModel(settings?.providers[id]?.model || "");
    setApiKey("");
    setModels([]);
    setTest(null);
    setNotice(null);
    setError(null);
  };

  /** Mark any edit as untested, so a stale green result never outlives its settings. */
  const invalidateTest = () => {
    setTest(null);
    setNotice(null);
  };

  const loadModels = useCallback(
    async (options: { key: string; url: string; auto: boolean }) => {
      const trimmedUrl = options.url.trim();
      if (!trimmedUrl || trimmedUrl.includes(" ") || !trimmedUrl.startsWith("http")) return;
      const spec = providers.find((provider) => provider.id === activeProvider);
      const saved = settings?.providers[activeProvider];
      // A provider that needs a key cannot be listed until one is available.
      if (spec?.keyRequired && !options.key.trim() && !saved?.configured) return;
      const seq = ++fetchSeq.current;
      setFetchingModels(true);
      if (!options.auto) setError(null);
      try {
        const result = await fetchAIModels({
          provider: activeProvider,
          apiKey: options.key.trim() || undefined,
          baseUrl: trimmedUrl,
        });
        if (seq !== fetchSeq.current) return;
        setModels(result.models);
        // First listing wins the model field so the provider is usable at once;
        // a model the user already chose is never replaced.
        if (!model.trim() && result.models.length === 1) setModel(result.models[0]);
        if (!options.auto) {
          setNotice(result.note || `Found ${result.models.length} model(s).`);
        }
      } catch (err) {
        if (seq !== fetchSeq.current) return;
        setModels([]);
        // Automatic listing stays quiet: the user is still typing. The error
        // shows when the listing is asked for explicitly or the test runs.
        if (!options.auto) setError(err instanceof Error ? err.message : "Could not fetch models.");
      } finally {
        if (seq === fetchSeq.current) setFetchingModels(false);
      }
    },
    [activeProvider, model, providers, settings]
  );

  const modelsUrl = baseUrl.trim();
  const savedEntry = settings?.providers[activeProvider];
  const canAutoFetch = Boolean(providers.length) && modelsUrl.length > 7;

  // Auto-fetch: once the base URL (and key, when required) look complete, list
  // the models without waiting for a button press.
  useEffect(() => {
    if (!canAutoFetch) return;
    const timer = window.setTimeout(() => {
      void loadModels({ key: apiKey, url: modelsUrl, auto: true });
    }, AUTO_FETCH_DELAY_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only when the address or key changes
  }, [canAutoFetch, modelsUrl, apiKey, activeProvider]);

  const runTest = async () => {
    setTesting(true);
    setError(null);
    setNotice(null);
    setTest(null);
    try {
      const result = await testAIConnection({
        provider: activeProvider,
        apiKey: apiKey.trim() || undefined,
        baseUrl: baseUrl.trim(),
        model: model.trim() || undefined,
      });
      setTest(result);
      if (result.ok) {
        setModels(result.models);
        if (result.model) setModel(result.model);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Connection test failed.");
    } finally {
      setTesting(false);
    }
  };

  const persist = async () => {
    setBusy(true);
    setError(null);
    try {
      const next: AIProviderSettings = {
        activeProvider,
        providers: {
          // Untouched providers keep their stored key: their masked key is not
          // sent back, so the server leaves the real one in place.
          ...Object.fromEntries(
            Object.entries(settings?.providers || {})
              .filter(([id]) => id !== activeProvider)
              .map(([id, entry]) => [id, toWritableEntry(entry, "")])
          ),
          [activeProvider]: toWritableEntry(
            { ...(settings?.providers[activeProvider] || {}), baseUrl: baseUrl.trim(), model: model.trim(), enabled: true },
            apiKey.trim()
          ),
        },
      };
      const saved = await saveAISettings(next);
      setSettings(saved);
      setApiKey("");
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
        apiKey: apiKey.trim() || undefined,
        baseUrl: baseUrl.trim(),
        model: model.trim() || undefined,
        projectId,
        selectedLayerIds,
      });
      setMessages((prev) => [...prev, { role: "assistant", content: result.reply }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "AI request failed.");
    } finally {
      setBusy(false);
    }
  };

  const spec = providers.find((provider) => provider.id === activeProvider);
  const compatible = spec?.chatStyle === "openai";
  const keyOptional = spec ? !spec.keyRequired : false;
  const fieldClass =
    "w-full min-h-10 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]";
  const labelClass = "mb-1 block text-xs font-medium uppercase tracking-wider text-[var(--text-secondary)]";
  const ghostButton =
    "inline-flex min-h-8 flex-1 items-center justify-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-xs font-medium disabled:opacity-45";
  const needsKey = Boolean(spec?.keyRequired) && !savedEntry?.configured && !apiKey.trim();
  const STEP_LABEL: Record<AIConnectionTest["step"], string> = {
    url: "Base URL",
    models: "Model listing",
    model: "Model",
    chat: "Chat request",
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--scrim)] p-4" onMouseDown={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-assistant-title"
        onMouseDown={(event) => event.stopPropagation()}
        className="flex h-[92vh] max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-overlay)] shadow-[var(--shadow-e3)]"
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-3">
          <div className="flex items-center gap-2">
            <Bot className="h-5 w-5 text-[var(--accent-text)]" />
            <h2 id="ai-assistant-title" className="text-sm font-bold">AI Assistant &amp; Smart Context</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close AI assistant" className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto md:grid-cols-[340px_1fr] md:overflow-hidden">
          <div className="amg-panel-scroll min-h-0 space-y-4 border-b border-[var(--border-subtle)] p-4 md:overflow-y-auto md:border-b-0 md:border-r">
            <div>
              <label className={labelClass} htmlFor="ai-provider">Provider</label>
              <select id="ai-provider" value={activeProvider} onChange={(event) => changeProvider(event.target.value)} className={fieldClass}>
                <optgroup label="OpenAI-compatible">
                  {providers.filter((provider) => provider.chatStyle === "openai").map((provider) => (
                    <option key={provider.id} value={provider.id}>{provider.label}</option>
                  ))}
                </optgroup>
                {providers.some((provider) => provider.chatStyle !== "openai") ? (
                  <optgroup label="Other APIs">
                    {providers.filter((provider) => provider.chatStyle !== "openai").map((provider) => (
                      <option key={provider.id} value={provider.id}>{provider.label}</option>
                    ))}
                  </optgroup>
                ) : null}
              </select>
              <p className="mt-1 text-xs leading-4 text-[var(--text-muted)]">
                {spec?.note || "Choose the service that answers AI requests."}
              </p>
              {compatible && activeProvider === "custom" ? (
                <p className="mt-1.5 rounded-md border border-[var(--accent-border)]/50 bg-[var(--bg-canvas)] px-2 py-1.5 text-xs leading-4 text-[var(--text-secondary)]">
                  Works with any server that exposes <span className="font-mono">/v1/chat/completions</span>:
                  OpenAI, DeepSeek, Groq, Mistral, OpenRouter, LM Studio, Ollama, vLLM, llama.cpp.
                  Enter its base URL (usually ending in <span className="font-mono">/v1</span>), add its API key if it
                  requires one, and the model list fills in automatically.
                </p>
              ) : null}
            </div>

            <div>
              <label className={labelClass} htmlFor="ai-base">Base URL</label>
              <input
                id="ai-base"
                type="url"
                spellCheck={false}
                value={baseUrl}
                onChange={(event) => {
                  setBaseUrl(event.target.value);
                  invalidateTest();
                }}
                onBlur={() => {
                  if (baseUrl.trim()) void loadModels({ key: apiKey, url: baseUrl, auto: false });
                }}
                placeholder={activeProvider === "custom" ? "https://api.example.com/v1" : "https://api.provider.com/v1"}
                className={`${fieldClass} font-mono`}
                aria-invalid={test?.ok === false && test.step === "url"}
              />
              {fetchingModels ? (
                <p className="mt-1 inline-flex items-center gap-1 text-xs text-[var(--text-muted)]" role="status">
                  <RefreshCw className="h-4 w-4 animate-spin" /> Fetching models…
                </p>
              ) : models.length > 0 ? (
                <p className="mt-1 text-xs text-[var(--success)]">{models.length} model(s) found automatically.</p>
              ) : null}
            </div>

            <div>
              <label className={labelClass} htmlFor="ai-key">
                API key{keyOptional ? <span className="normal-case tracking-normal text-[var(--text-muted)]"> · optional for this provider</span> : null}
              </label>
              <div className="relative">
                <input
                  id="ai-key"
                  type={showKey ? "text" : "password"}
                  autoComplete="off"
                  spellCheck={false}
                  value={apiKey}
                  onChange={(event) => {
                    setApiKey(event.target.value);
                    invalidateTest();
                  }}
                  placeholder={savedEntry?.configured ? "Saved key — leave blank to keep" : keyOptional ? "Not required by this server" : "sk-..."}
                  className={`${fieldClass} pr-9 font-mono`}
                />
                <button
                  type="button"
                  onClick={() => setShowKey((value) => !value)}
                  aria-label={showKey ? "Hide API key" : "Show API key"}
                  className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <p className="mt-1 text-xs leading-4 text-[var(--text-muted)]">
                Stored only on this computer by the Ai Magic Grab backend and sent only to the base URL above.
              </p>
            </div>

            <div>
              <label className={labelClass} htmlFor="ai-model">Model</label>
              {models.length > 0 ? (
                <select
                  id="ai-model"
                  value={models.includes(model) ? model : ""}
                  onChange={(event) => {
                    setModel(event.target.value);
                    invalidateTest();
                  }}
                  className={fieldClass}
                >
                  {!models.includes(model) ? <option value="" disabled>{model.trim() || "Select a fetched model"}</option> : null}
                  {models.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              ) : null}
              <input
                id={models.length > 0 ? "ai-model-manual" : "ai-model"}
                list="ai-model-options"
                spellCheck={false}
                value={model}
                onChange={(event) => {
                  setModel(event.target.value);
                  invalidateTest();
                }}
                placeholder={models.length > 0 ? "Or type any other model id" : "Model id, e.g. gpt-4o-mini"}
                aria-label="Model id"
                className={`${fieldClass} font-mono ${models.length > 0 ? "mt-1.5" : ""}`}
              />
              <datalist id="ai-model-options">
                {models.map((item) => <option key={item} value={item} />)}
              </datalist>
            </div>

            <div className="flex gap-2">
              <button type="button" onClick={() => void loadModels({ key: apiKey, url: baseUrl, auto: false })} disabled={fetchingModels} className={ghostButton}>
                <RefreshCw className={`h-4 w-4 ${fetchingModels ? "animate-spin" : ""}`} /> Fetch models
              </button>
              <button
                type="button"
                onClick={() => void runTest()}
                disabled={testing || needsKey || !baseUrl.trim()}
                title={needsKey ? "Enter an API key first" : "List models and send a one-line test message"}
                className={`${ghostButton} border-[var(--accent-border)] text-[var(--accent-text)]`}
              >
                <Zap className={`h-4 w-4 ${testing ? "animate-pulse" : ""}`} /> {testing ? "Testing…" : "Test connection"}
              </button>
              <button type="button" onClick={() => void persist()} disabled={busy} className="inline-flex min-h-8 flex-1 items-center justify-center gap-1 rounded-md bg-[var(--accent)] px-2 text-xs font-medium text-white disabled:opacity-45">
                <CheckCircle2 className="h-4 w-4" /> Save
              </button>
            </div>

            {test ? (
              <div
                role={test.ok ? "status" : "alert"}
                data-testid="ai-test-result"
                className={`rounded-lg border p-3 text-xs leading-4 ${
                  test.ok
                    ? "border-[var(--success)]/50 bg-[var(--bg-canvas)]"
                    : "border-[var(--danger)]/50 bg-[var(--bg-canvas)]"
                }`}
              >
                <div className={`flex items-center gap-1.5 font-medium ${test.ok ? "text-[var(--success)]" : "text-[var(--danger)]"}`}>
                  {test.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
                  {test.ok ? "Connected" : `Failed at ${STEP_LABEL[test.step]}`}
                  <span className="ml-auto font-mono font-normal text-[var(--text-muted)]">{test.latencyMs} ms</span>
                </div>
                <p className="mt-1.5 text-[var(--text-secondary)]">{test.message}</p>
                {test.ok ? (
                  <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[var(--text-muted)]">
                    <dt>Model</dt>
                    <dd className="break-all font-mono text-[var(--text-primary)]">{test.model}</dd>
                    <dt>Reply</dt>
                    <dd className="font-mono text-[var(--text-primary)]">{test.reply.trim().slice(0, 120) || "(empty)"}</dd>
                  </dl>
                ) : null}
              </div>
            ) : null}

            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
              <div className="mb-2 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-[var(--text-secondary)]">
                <Sparkles className="h-4 w-4 text-[var(--accent-text)]" /> Smart context
              </div>
              <p className="mb-1 text-xs leading-4 text-[var(--text-muted)]">
                Every message automatically carries a summary of this document, so answers refer to the real layers.
              </p>
              {[
                { label: "Layers", value: includeLayers, set: setIncludeLayers },
                { label: "Selection", value: includeSelection, set: setIncludeSelection },
                { label: "Detections", value: includeDetection, set: setIncludeDetection },
              ].map((item) => (
                <label key={item.label} className="flex items-center justify-between py-1 text-xs text-[var(--text-secondary)]">
                  {item.label}
                  <input type="checkbox" checked={item.value} onChange={(e) => item.set(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
                </label>
              ))}
              <button type="button" onClick={() => void refreshContext()} disabled={busy} className="mt-2 min-h-8 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-xs font-medium disabled:opacity-45">
                {context ? `Preview context (~${context.approxTokens} tokens)` : "Preview context"}
              </button>
              {context ? (
                <pre className="mt-2 max-h-28 overflow-auto whitespace-pre-wrap rounded bg-[var(--bg-panel)] p-2 text-xs leading-relaxed text-[var(--text-muted)]">{context.summary}</pre>
              ) : null}
            </div>
          </div>

          <div className="flex min-h-[320px] flex-col md:min-h-0">
            <div className="amg-panel-scroll min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
              {messages.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[var(--border-subtle)] p-6 text-center text-xs leading-5 text-[var(--text-muted)]">
                  Ask about this design, request object names, or get copy suggestions. Smart context keeps the answer tied to the current layers.
                </div>
              ) : null}
              {messages.map((message, index) => (
                <div key={index} className={`max-w-[88%] whitespace-pre-wrap rounded-lg px-3 py-2 text-xs leading-relaxed ${message.role === "user" ? "ml-auto bg-[var(--accent)] text-white" : "bg-[var(--bg-elevated)] text-[var(--text-primary)]"}`}>
                  {message.content}
                </div>
              ))}
              {busy ? <p className="text-xs text-[var(--text-muted)]">Working...</p> : null}
              {error ? <p role="alert" className="text-xs text-[var(--danger)]">{error}</p> : null}
              {notice ? <p role="status" className="text-xs text-[var(--success)]">{notice}</p> : null}
            </div>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void send();
              }}
              className="flex shrink-0 gap-2 border-t border-[var(--border-subtle)] p-3"
            >
              <input
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder="Ask about the current image..."
                aria-label="AI prompt"
                className="min-h-10 flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 text-xs"
              />
              <button type="submit" disabled={busy || !input.trim()} className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 text-xs font-medium text-white disabled:opacity-45">
                <Send className="h-4 w-4" /> Send
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
