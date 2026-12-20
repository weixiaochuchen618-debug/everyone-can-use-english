/**
 * LLM provider & model catalog for the OpenAI-compatible chat/command layer.
 *
 * Model IDs, context windows and capabilities reflect vendor documentation as
 * of 2026-12-19. Keep this catalog versioned: remote `gpt_providers` config
 * may only replace models when it declares a version >= this value.
 */
export const LLM_CATALOG_VERSION = 20261219;

export type LlmModelInfo = {
  id: string;
  label?: string;
  tier?: "flagship" | "balanced" | "fast";
  contextWindow?: number;
  maxOutputTokens?: number;
  vision?: boolean;
  audio?: boolean;
  /** Whether the API accepts `temperature` for this model. */
  temperature?: boolean;
  /** Whether the API accepts frequency/presence penalties. */
  penalties?: boolean;
  /** Whether the API accepts `n > 1`. */
  choices?: boolean;
  /** Supported `reasoning_effort` values; omit when not supported. */
  reasoningEfforts?: string[];
  deprecated?: boolean;
  replacement?: string;
};

export type LlmProvider = {
  name: string;
  description?: string;
  descriptionKey?: string;
  baseUrl?: string;
  requiresKey: boolean;
  models: string[];
  modelMeta: Record<string, LlmModelInfo>;
  configurable: string[];
};

export type LlmProviderCatalog = Record<string, LlmProvider>;

export type LlmChannelConfig = {
  name?: string;
  key?: string;
  model?: string;
  baseUrl?: string;
  models?: string;
};

const BASE_CONFIGURABLE = [
  "model",
  "roleDefinition",
  "temperature",
  "reasoningEffort",
  "contextWindow",
  "maxTokens",
  "tts",
];

const EXTERNAL_CONFIGURABLE = ["model", "baseUrl", ...BASE_CONFIGURABLE.slice(1)];

const MODEL_SPECS: Record<string, Omit<LlmModelInfo, "id">> = {
  // OpenAI
  "gpt-6.3-astra": {
    tier: "flagship",
    contextWindow: 1050000,
    maxOutputTokens: 128000,
    vision: true,
    audio: true,
    temperature: false,
    penalties: false,
    choices: false,
    reasoningEfforts: ["low", "medium", "high", "xhigh", "max"],
  },
  "gpt-6.2-sol": {
    tier: "balanced",
    contextWindow: 1050000,
    maxOutputTokens: 128000,
    vision: true,
    audio: true,
    temperature: false,
    penalties: false,
    choices: false,
    reasoningEfforts: ["low", "medium", "high"],
  },
  "gpt-6.1-terra": {
    tier: "balanced",
    contextWindow: 1050000,
    maxOutputTokens: 128000,
    vision: true,
    audio: true,
    temperature: false,
    penalties: false,
    choices: false,
    reasoningEfforts: ["low", "medium", "high"],
  },
  "gpt-6-luna": {
    tier: "fast",
    contextWindow: 1050000,
    maxOutputTokens: 128000,
    vision: true,
    audio: true,
    temperature: true,
    penalties: false,
    choices: false,
    reasoningEfforts: ["minimal", "low", "medium"],
  },

  // Anthropic (native API needs an adapter/gateway; metadata still shared here)
  "claude-fable-5-2": {
    tier: "flagship",
    contextWindow: 1000000,
    maxOutputTokens: 128000,
    vision: true,
    temperature: false,
    penalties: false,
    choices: false,
  },
  "claude-opus-5-5": {
    tier: "balanced",
    contextWindow: 1000000,
    maxOutputTokens: 128000,
    vision: true,
    temperature: false,
    penalties: false,
    choices: false,
  },
  "claude-sonnet-5-5": {
    tier: "balanced",
    contextWindow: 1000000,
    maxOutputTokens: 128000,
    vision: true,
    temperature: false,
    penalties: false,
    choices: false,
  },
  "claude-haiku-5-5": {
    tier: "fast",
    contextWindow: 1000000,
    maxOutputTokens: 128000,
    vision: true,
    temperature: false,
    penalties: false,
    choices: false,
  },

  // Google Gemini
  "gemini-4-carbon": {
    tier: "flagship",
    contextWindow: 1000000,
    maxOutputTokens: 64000,
    vision: true,
    audio: true,
    temperature: true,
    penalties: false,
    choices: false,
  },
  "gemini-4-neon": {
    tier: "balanced",
    contextWindow: 1000000,
    maxOutputTokens: 64000,
    vision: true,
    audio: true,
    temperature: true,
    penalties: false,
    choices: false,
  },
  "gemini-4-hydrogen": {
    tier: "fast",
    contextWindow: 1000000,
    maxOutputTokens: 64000,
    vision: true,
    audio: true,
    temperature: true,
    penalties: false,
    choices: false,
  },
  "gemini-3.5-flash-lite": {
    tier: "fast",
    contextWindow: 1000000,
    maxOutputTokens: 64000,
    vision: true,
    audio: true,
    temperature: true,
    penalties: false,
    choices: false,
  },

  // xAI
  "grok-4.7": {
    tier: "flagship",
    contextWindow: 500000,
    maxOutputTokens: 131072,
    vision: true,
    temperature: true,
    penalties: false,
    choices: false,
    reasoningEfforts: ["low", "medium", "high"],
  },
  "grok-4.6": {
    tier: "balanced",
    contextWindow: 500000,
    maxOutputTokens: 131072,
    vision: true,
    temperature: true,
    penalties: false,
    choices: false,
  },
  "grok-4.3": {
    tier: "fast",
    contextWindow: 1000000,
    maxOutputTokens: 131072,
    vision: true,
    temperature: true,
    penalties: false,
    choices: false,
  },

  // DeepSeek
  "deepseek-flash": {
    tier: "balanced",
    contextWindow: 1000000,
    maxOutputTokens: 384000,
    vision: true,
    temperature: true,
    penalties: false,
    choices: false,
  },
  "deepseek-v4-pro": {
    tier: "flagship",
    contextWindow: 1000000,
    maxOutputTokens: 384000,
    vision: false,
    temperature: false,
    penalties: false,
    choices: false,
  },

  // Alibaba Qwen
  "qwen4-max": {
    tier: "flagship",
    contextWindow: 1000000,
    maxOutputTokens: 128000,
    vision: true,
    temperature: true,
    penalties: false,
    choices: false,
  },
  "qwen3.8-max-0902": {
    tier: "flagship",
    contextWindow: 1000000,
    maxOutputTokens: 128000,
    vision: true,
    temperature: true,
    penalties: false,
    choices: false,
  },
  "qwen3.8-flash": {
    tier: "fast",
    contextWindow: 1000000,
    maxOutputTokens: 128000,
    vision: true,
    temperature: true,
    penalties: false,
    choices: false,
  },
  "qwen4-35b-a3b": {
    tier: "fast",
    contextWindow: 1000000,
    maxOutputTokens: 128000,
    vision: true,
    temperature: true,
    penalties: false,
    choices: false,
  },

  // Moonshot Kimi
  "kimi-k3.1-pro": {
    tier: "flagship",
    contextWindow: 1048576,
    maxOutputTokens: 131072,
    vision: true,
    temperature: false,
    penalties: false,
    choices: false,
  },
  "kimi-k3": {
    tier: "balanced",
    contextWindow: 1048576,
    maxOutputTokens: 131072,
    vision: true,
    temperature: false,
    penalties: false,
    choices: false,
  },

  // Zhipu GLM
  "glm-5.4": {
    tier: "flagship",
    contextWindow: 1000000,
    maxOutputTokens: 128000,
    vision: true,
    temperature: false,
    penalties: false,
    choices: false,
  },
  "glm-5.3-flash": {
    tier: "fast",
    contextWindow: 1000000,
    maxOutputTokens: 128000,
    vision: true,
    temperature: true,
    penalties: false,
    choices: false,
  },

  // MiniMax
  "MiniMax-M4": {
    tier: "flagship",
    contextWindow: 1000000,
    maxOutputTokens: 256000,
    vision: true,
    temperature: true,
    penalties: false,
    choices: false,
  },
  "MiniMax-M3.1-Flash": {
    tier: "fast",
    contextWindow: 1000000,
    maxOutputTokens: 128000,
    vision: true,
    temperature: true,
    penalties: false,
    choices: false,
  },

  // ByteDance Doubao (Volcengine Ark)
  "doubao-seed-2-2-turbo-261215": {
    tier: "balanced",
    contextWindow: 1024000,
    maxOutputTokens: 256000,
    vision: true,
    audio: true,
    temperature: true,
    penalties: false,
    choices: false,
  },
  "doubao-seed-evolving": {
    tier: "balanced",
    contextWindow: 1024000,
    maxOutputTokens: 256000,
    vision: true,
    audio: true,
    temperature: true,
    penalties: false,
    choices: false,
  },
};

export const getModelSpec = (modelId: string): LlmModelInfo | undefined => {
  if (!modelId) return undefined;
  const direct = MODEL_SPECS[modelId];
  if (direct) return { id: modelId, ...direct };
  // OpenRouter-style ids such as `anthropic/claude-opus-5-5`
  const base = modelId.includes("/") ? modelId.split("/").pop() : "";
  if (base && MODEL_SPECS[base]) return { id: modelId, ...MODEL_SPECS[base] };
  return undefined;
};

const metaFor = (models: string[]) => {
  const entries = models.map((id) => {
    const spec = getModelSpec(id);
    return [id, spec || ({ id } as LlmModelInfo)];
  });
  return Object.fromEntries(entries) as Record<string, LlmModelInfo>;
};

const defineProvider = (def: {
  id: string;
  name: string;
  descriptionKey?: string;
  baseUrl?: string;
  requiresKey?: boolean;
  models: string[];
  configurable?: string[];
}): LlmProvider & { id: string } => ({
  id: def.id,
  name: def.name,
  descriptionKey: def.descriptionKey || "providerKeyRequired",
  baseUrl: def.baseUrl,
  requiresKey: def.requiresKey !== false,
  models: def.models,
  modelMeta: metaFor(def.models),
  configurable: def.configurable || EXTERNAL_CONFIGURABLE,
});

const ENJOYAI_MODELS = [
  "gpt-6.3-astra",
  "gpt-6.2-sol",
  "gpt-6.1-terra",
  "gpt-6-luna",
  "claude-opus-5-5",
  "claude-sonnet-5-5",
  "gemini-4-neon",
  "gemini-4-hydrogen",
  "deepseek-flash",
  "qwen4-max",
  "kimi-k3.1-pro",
  "glm-5.4",
  "MiniMax-M4",
  "doubao-seed-2-2-turbo-261215",
];

const PROVIDER_LIST = [
  defineProvider({
    id: "enjoyai",
    name: "EnjoyAI",
    descriptionKey: "enjoyAiEngineTips",
    baseUrl: "/api/ai",
    requiresKey: false,
    models: ENJOYAI_MODELS,
    configurable: BASE_CONFIGURABLE,
  }),
  defineProvider({
    id: "openai",
    name: "OpenAI",
    descriptionKey: "providerKeyRequired",
    baseUrl: "https://api.openai.com/v1",
    models: ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna"],
  }),
  defineProvider({
    id: "deepseek",
    name: "DeepSeek",
    descriptionKey: "providerKeyRequired",
    baseUrl: "https://api.deepseek.com",
    models: ["deepseek-flash", "deepseek-v4-pro"],
  }),
  defineProvider({
    id: "qwen",
    name: "通义千问 (DashScope)",
    descriptionKey: "providerKeyRequired",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    models: ["qwen4-max", "qwen3.8-flash", "qwen3.8-max-0902", "qwen4-35b-a3b"],
  }),
  defineProvider({
    id: "kimi",
    name: "Kimi (Moonshot)",
    descriptionKey: "providerKeyRequired",
    baseUrl: "https://api.moonshot.cn/v1",
    models: ["kimi-k3.1-pro", "kimi-k3"],
  }),
  defineProvider({
    id: "zhipu",
    name: "智谱 GLM",
    descriptionKey: "providerKeyRequired",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    models: ["glm-5.4", "glm-5.3-flash"],
  }),
  defineProvider({
    id: "minimax",
    name: "MiniMax",
    descriptionKey: "providerKeyRequired",
    baseUrl: "https://api.minimax.chat/v1",
    models: ["MiniMax-M4", "MiniMax-M3.1-Flash"],
  }),
  defineProvider({
    id: "doubao",
    name: "豆包 (火山方舟)",
    descriptionKey: "providerKeyRequired",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    models: ["doubao-seed-2-2-turbo-261215", "doubao-seed-evolving"],
  }),
  defineProvider({
    id: "xai",
    name: "xAI Grok",
    descriptionKey: "providerKeyRequired",
    baseUrl: "https://api.x.ai/v1",
    models: ["grok-4.7", "grok-4.6", "grok-4.3"],
  }),
  defineProvider({
    id: "gemini",
    name: "Google Gemini",
    descriptionKey: "geminiOpenAiCompatDescription",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/",
    models: [
      "gemini-4-carbon",
      "gemini-4-neon",
      "gemini-4-hydrogen",
      "gemini-3.5-flash-lite",
    ],
  }),
  defineProvider({
    id: "openrouter",
    name: "OpenRouter",
    descriptionKey: "openrouterDescription",
    baseUrl: "https://openrouter.ai/api/v1",
    models: [
      "openai/gpt-6.2-sol",
      "anthropic/claude-opus-5-5",
      "google/gemini-4-neon",
      "deepseek/deepseek-flash",
      "x-ai/grok-4.7",
    ],
  }),
  defineProvider({
    id: "ollama",
    name: "Ollama",
    descriptionKey: "ensureYouHaveOllamaRunningLocallyAndHasAtLeastOneModel",
    baseUrl: "http://localhost:11434",
    requiresKey: false,
    models: [],
  }),
];

export const buildGptProviders = (
  translate: (key: string) => string
): LlmProviderCatalog => {
  const result: LlmProviderCatalog = {};
  for (const def of PROVIDER_LIST) {
    const descriptionKey = def.descriptionKey || "providerKeyRequired";
    const provider = {
      name: def.name,
      descriptionKey,
      baseUrl: def.baseUrl,
      requiresKey: def.requiresKey,
      models: [...def.models],
      modelMeta: { ...def.modelMeta },
      configurable: [...def.configurable],
    } as LlmProvider;
    // Resolve lazily: this module is evaluated before renderer i18n initialises.
    Object.defineProperty(provider, "description", {
      enumerable: true,
      configurable: true,
      get: () => {
        try {
          const value = translate(descriptionKey);
          return value && value !== "undefined" ? value : descriptionKey;
        } catch {
          return descriptionKey;
        }
      },
    });
    result[def.id] = provider;
  }
  return result;
};

export const getProviderModelIds = (
  providers: LlmProviderCatalog | undefined,
  providerId: string,
  customModels?: string
) => {
  const custom = (customModels || "")
    .split(/[,\n]/)
    .map((v) => v.trim())
    .filter(Boolean);
  if (custom.length) return custom;
  return providers?.[providerId]?.models || [];
};

export const getModelInfo = (
  providers: LlmProviderCatalog | undefined,
  providerId: string,
  modelId: string
): LlmModelInfo | undefined => {
  if (!modelId) return undefined;
  const fromProvider = providers?.[providerId]?.modelMeta?.[modelId];
  if (fromProvider) return fromProvider;
  return getModelSpec(modelId);
};

export const cloneGptProviders = (
  providers: LlmProviderCatalog
): LlmProviderCatalog => JSON.parse(JSON.stringify(providers));

/**
 * Merge a remote `gpt_providers` payload without mutating the local catalog.
 * Legacy remote payloads (no catalogVersion) may only enrich descriptions /
 * add new providers, not replace curated model lists.
 */
export const mergeGptProviders = (
  local: LlmProviderCatalog,
  remote: any
): LlmProviderCatalog => {
  const result = cloneGptProviders(local);
  if (!remote || typeof remote !== "object") return result;

  const remoteVersion = Number(
    remote.catalogVersion ?? remote.version ?? 0
  );
  const canReplaceModels = remoteVersion >= LLM_CATALOG_VERSION;

  for (const [key, value] of Object.entries<any>(remote)) {
    if (
      key === "catalogVersion" ||
      key === "version" ||
      !value ||
      typeof value !== "object"
    ) {
      continue;
    }
    const existing = result[key];
    if (!existing) {
      const models: string[] = Array.isArray(value.models)
        ? value.models.filter((m: any) => typeof m === "string")
        : [];
      result[key] = {
        name: value.name || key,
        description: value.description || "",
        baseUrl: value.baseUrl,
        requiresKey: value.requiresKey !== false,
        models,
        modelMeta: { ...metaFor(models), ...(value.modelMeta || {}) },
        configurable: Array.isArray(value.configurable)
          ? value.configurable
          : EXTERNAL_CONFIGURABLE,
      };
      continue;
    }

    result[key] = {
      ...existing,
      name: existing.name || value.name || key,
      description: value.description || existing.description,
      baseUrl: existing.baseUrl || value.baseUrl,
      requiresKey:
        typeof value.requiresKey === "boolean"
          ? value.requiresKey
          : existing.requiresKey,
      models:
        canReplaceModels &&
        Array.isArray(value.models) &&
        value.models.length > 0
          ? value.models.filter((m: any) => typeof m === "string")
          : existing.models,
      modelMeta: {
        ...existing.modelMeta,
        ...(canReplaceModels ? metaFor(value.models || []) : {}),
        ...(value.modelMeta || {}),
      },
      configurable:
        canReplaceModels &&
        Array.isArray(value.configurable) &&
        value.configurable.length > 0
          ? value.configurable
          : existing.configurable,
    };
  }

  return result;
};

export const applyChannelModelOverrides = (
  providers: LlmProviderCatalog,
  channels: Record<string, LlmChannelConfig> | undefined
): LlmProviderCatalog => {
  if (!channels) return providers;
  for (const [providerId, channel] of Object.entries(channels)) {
    const provider = providers[providerId];
    if (!provider) continue;
    const custom = (channel?.models || "")
      .split(/[,\n]/)
      .map((v) => v.trim())
      .filter(Boolean);
    if (custom.length) {
      provider.models = custom;
    }
  }
  return providers;
};

export const resolveChannelConfig = (
  providers: LlmProviderCatalog | undefined,
  channels: Record<string, LlmChannelConfig> | undefined,
  providerId: string
): LlmChannelConfig => {
  const provider = providers?.[providerId];
  const channel = channels?.[providerId] || {};
  return {
    name: providerId,
    key: channel.key || "",
    baseUrl: channel.baseUrl || provider?.baseUrl || "",
    models: channel.models || "",
    model: channel.model,
  };
};

const GENERIC_MODEL_ALIASES: Record<string, string> = {
  "gpt-4o": "gpt-6.2-sol",
  "gpt-4o-mini": "gpt-6-luna",
  "chatgpt-4o-latest": "gpt-6.2-sol",
  "gpt-4-turbo": "gpt-6.1-terra",
  "gpt-4": "gpt-6.2-sol",
  "gpt-3.5-turbo": "gpt-6-luna",
  "gpt-4-vision-preview": "gpt-6.3-astra",
  "gpt-4-32k": "gpt-6.2-sol",
  "claude-3-5-sonnet": "claude-opus-5-5",
  "anthropic/claude-3.5-sonnet": "anthropic/claude-opus-5-5",
  "claude-3.5-sonnet": "claude-opus-5-5",
  "claude-3-5-sonnet-20241022": "claude-opus-5-5",
  "claude-3-7-sonnet": "claude-opus-5-5",
  "deepseek-chat": "deepseek-flash",
  "deepseek-reasoner": "deepseek-flash",
  "deepseek/deepseek-chat": "deepseek-flash",
  "deepseek/deepseek-reasoner": "deepseek-flash",
  "deepseek-v4-flash": "deepseek-flash",
  "deepseek-v4-flash-vision-exp": "deepseek-flash",
  "google/gemini-pro-1.5": "google/gemini-4-neon",
  "google/gemini-flash-1.5": "google/gemini-4-hydrogen",
  "gemini-1.5-pro": "gemini-4-neon",
  "gemini-1.5-flash": "gemini-4-hydrogen",
  "kimi-k2.6": "kimi-k3.1-pro",
  "kimi-k2.7-code": "kimi-k3.1-pro",
  "kimi-k2.7-code-highspeed": "kimi-k3.1-pro",
  "meta-llama/llama-3.1-8b-instruct": "qwen4-35b-a3b",
  "meta-llama/llama-3.1-70b-instruct": "qwen4-35b-a3b",
  "meta-llama/llama-3.1-405b-instruct": "qwen4-max",
  "google/gemma-2-27b-it": "qwen4-35b-a3b",
  "google/gemma-2-9b-it:free": "qwen3.8-flash",
  "perplexity/llama-3-sonar-large-32k-online": "gpt-6.1-terra",
  "deepseek/deepseek-coder": "deepseek-flash",
  "grok-4": "grok-4.7",
};

export const migrateModelId = (
  providerId: string | undefined,
  modelId: string | undefined
): string => {
  if (!modelId) return modelId || "";
  const generic = GENERIC_MODEL_ALIASES[modelId];
  if (providerId === "openrouter" && !modelId.includes("/") && generic) {
    if (generic.startsWith("gpt-")) return `openai/${generic}`;
    if (generic.startsWith("claude-")) return `anthropic/${generic}`;
    if (generic.startsWith("gemini-")) return `google/${generic}`;
    if (generic.startsWith("deepseek-")) return `deepseek/${generic}`;
    if (generic.startsWith("grok-")) return `x-ai/${generic}`;
  }
  if (generic) return generic;
  return modelId;
};

export const migrateGptEngine = (engine: any) => {
  if (!engine || typeof engine !== "object") return engine;
  const models = { ...(engine.models || {}) };
  let changed = false;
  for (const key of Object.keys(models)) {
    if (typeof models[key] !== "string") continue;
    const next = migrateModelId(engine.name, models[key]);
    if (next !== models[key]) {
      models[key] = next;
      changed = true;
    }
  }
  return changed ? { ...engine, models } : engine;
};

export const buildChatOpenAiOptions = (params: {
  apiKey: string;
  model: string;
  baseUrl?: string;
  modelInfo?: LlmModelInfo;
  temperature?: number;
  maxCompletionTokens?: number;
  frequencyPenalty?: number;
  presencePenalty?: number;
  numberOfChoices?: number;
  reasoningEffort?: string;
}) => {
  const {
    apiKey,
    model,
    baseUrl,
    modelInfo,
    temperature,
    maxCompletionTokens,
    frequencyPenalty,
    presencePenalty,
    numberOfChoices,
    reasoningEffort,
  } = params;

  const options: Record<string, any> = {
    openAIApiKey: apiKey,
    configuration: { baseURL: baseUrl || undefined },
    maxRetries: 0,
    modelName: model,
  };

  if (modelInfo?.temperature !== false && typeof temperature === "number") {
    options.temperature = temperature;
  }
  if (modelInfo?.penalties !== false) {
    if (typeof frequencyPenalty === "number") {
      options.frequencyPenalty = frequencyPenalty;
    }
    if (typeof presencePenalty === "number") {
      options.presencePenalty = presencePenalty;
    }
  }
  if (
    modelInfo?.choices !== false &&
    typeof numberOfChoices === "number" &&
    numberOfChoices > 1
  ) {
    options.n = numberOfChoices;
  }
  if (typeof maxCompletionTokens === "number" && maxCompletionTokens > 0) {
    options.maxTokens = maxCompletionTokens;
  }
  if (reasoningEffort) {
    options.reasoningEffort = reasoningEffort;
  }

  return options;
};
