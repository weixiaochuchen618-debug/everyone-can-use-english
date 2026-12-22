import { createContext, useEffect, useState, useContext } from "react";
import {
  AppSettingsProviderContext,
  DbProviderContext,
} from "@renderer/context";
import { SttEngineOptionEnum, UserSettingKeyEnum } from "@/types/enums";
import { GPT_PROVIDERS, TTS_PROVIDERS } from "@renderer/components";
import {
  applyChannelModelOverrides,
  cloneGptProviders,
  mergeGptProviders,
  migrateGptEngine,
  resolveChannelConfig,
  type LlmChannelConfig,
  type LlmProviderCatalog,
} from "@renderer/lib/llm-providers";
import { WHISPER_MODELS } from "@/constants";
import {
  KOKORO_ENGINE,
  modelForLanguage,
  normalizeKokoroSpeed,
  resolveKokoroVoice,
} from "@/shared/kokoro";
import log from "electron-log/renderer";

const logger = log.scope("ai-settings-provider.tsx");

type AISettingsProviderState = {
  sttEngine?: SttEngineOptionEnum;
  setSttEngine?: (name: string) => Promise<void>;
  openai?: LlmProviderType;
  setOpenai?: (config: LlmProviderType) => Promise<void>;
  channels?: Record<string, LlmChannelConfig>;
  setChannel?: (
    providerId: string,
    config: LlmChannelConfig
  ) => Promise<void>;
  getChannelConfig?: (providerId: string) => LlmProviderType;
  setGptEngine?: (engine: GptEngineSettingType) => void;
  currentGptEngine?: GptEngineSettingType;
  gptProviders?: LlmProviderCatalog;
  ttsProviders?: typeof TTS_PROVIDERS;
  ttsConfig?: TtsConfigType;
  setTtsConfig?: (config: TtsConfigType) => Promise<void>;
  echogardenSttConfig?: EchogardenSttConfigType;
  setEchogardenSttConfig?: (config: EchogardenSttConfigType) => Promise<void>;
};

const initialState: AISettingsProviderState = {};

export const AISettingsProviderContext =
  createContext<AISettingsProviderState>(initialState);

export const AISettingsProvider = ({
  children,
}: {
  children: React.ReactNode;
}) => {
  const { EnjoyApp, libraryPath, user, apiUrl, webApi, learningLanguage } =
    useContext(AppSettingsProviderContext);
  const [gptProviders, setGptProviders] = useState<LlmProviderCatalog>(() =>
    cloneGptProviders(GPT_PROVIDERS)
  );
  const [ttsProviders, setTtsProviders] = useState<any>(TTS_PROVIDERS);
  const db = useContext(DbProviderContext);

  const [sttEngine, setSttEngine] = useState<SttEngineOptionEnum>(
    SttEngineOptionEnum.ENJOY_AZURE
  );
  const [ttsConfig, setTtsConfig] = useState<TtsConfigType>(null);
  const [echogardenSttConfig, setEchogardenSttConfig] =
    useState<EchogardenSttConfigType>(null);
  const [gptEngine, setGptEngine] = useState<GptEngineSettingType>({
    name: "enjoyai",
    models: {
      default: "gpt-6.2-sol",
    },
  });
  const [channels, setChannels] = useState<Record<string, LlmChannelConfig>>(
    {}
  );

  const openai: LlmProviderType | null = channels.openai
    ? Object.assign({ name: "openai" }, channels.openai)
    : null;

  const getChannelConfig = (providerId: string): LlmProviderType => {
    return resolveChannelConfig(gptProviders, channels, providerId);
  };

  const refreshGptProviders = async () => {
    let providers = cloneGptProviders(GPT_PROVIDERS);

    try {
      const config = await webApi.config("gpt_providers");
      providers = mergeGptProviders(providers, config);
    } catch (e: any) {
      console.warn(`Failed to fetch remote GPT config: ${e?.message || e}`);
    }

    providers = applyChannelModelOverrides(providers, channels);

    if (providers["ollama"]) {
      try {
        const ollamaBase = (
          channels?.ollama?.baseUrl ||
          providers["ollama"].baseUrl ||
          "http://localhost:11434"
        ).replace(/\/+$/, "");
        const response = await fetch(`${ollamaBase}/api/tags`);
        if (response.ok) {
          const data = await response.json();
          providers["ollama"].models = (data?.models || []).map(
            (m: any) => m.name
          );
        }
      } catch (e: any) {
        console.warn(`No ollama server found: ${e?.message || e}`);
      }
    }

    setGptProviders(providers);
  };

  const refreshTtsProviders = async () => {
    const providers = JSON.parse(JSON.stringify(TTS_PROVIDERS));

    try {
      const config = await webApi.config("tts_providers_v2");
      Object.assign(providers, config);
    } catch (e: any) {
      console.warn(`Failed to fetch remote TTS config: ${e?.message || e}`);
    }

    setTtsProviders(providers);
  };

  const refreshTtsConfig = async () => {
    let config = await EnjoyApp.userSettings.get(UserSettingKeyEnum.TTS_CONFIG);
    if (!config) {
      config = {
        engine: "enjoyai",
        model: "openai/tts-1",
        voice: "alloy",
        language: learningLanguage,
      };
      EnjoyApp.userSettings.set(UserSettingKeyEnum.TTS_CONFIG, config);
    }
    if (config?.engine === KOKORO_ENGINE) {
      // Migrate legacy Kokoro configs: old builds only had v1.1-zh, so an
      // English selection was stored as v1.1-zh + af_maple/af_sol/bf_vale.
      // Route English to the v1.0 model (20 American English voices) now.
      const rawLanguage = config.language;
      const language =
        rawLanguage === "en-US" || rawLanguage === "en-GB"
          ? "en-US"
          : "zh-CN";
      const model = modelForLanguage(language);
      const voice = resolveKokoroVoice(config.voice, language, model);
      const speed = normalizeKokoroSpeed(config.speed);
      if (
        config.language !== language ||
        config.model !== model ||
        config.voice !== voice ||
        config.speed !== speed
      ) {
        config = { ...config, language, model, voice, speed };
        EnjoyApp.userSettings
          .set(UserSettingKeyEnum.TTS_CONFIG, config)
          .catch(() => {});
      }
    }
    setTtsConfig(config);
  };

  const handleSetTtsConfig = async (config: TtsConfigType) => {
    return EnjoyApp.userSettings
      .set(UserSettingKeyEnum.TTS_CONFIG, config)
      .then(() => {
        setTtsConfig(config);
      });
  };

  const refreshEchogardenSttConfig = async () => {
    let config = await EnjoyApp.userSettings.get(UserSettingKeyEnum.ECHOGARDEN);

    if (!config) {
      let model = "tiny";
      const whisperModel =
        (await EnjoyApp.userSettings.get(UserSettingKeyEnum.WHISPER)) || "";
      if (WHISPER_MODELS.includes(whisperModel)) {
        model = whisperModel;
      } else {
        if (whisperModel.match(/tiny/)) {
          model = "tiny";
        } else if (whisperModel.match(/base/)) {
          model = "base";
        } else if (whisperModel.match(/small/)) {
          model = "small";
        } else if (whisperModel.match(/medium/)) {
          model = "medium";
        } else if (whisperModel.match(/large/)) {
          model = "large-v3-turbo";
        }

        if (
          learningLanguage.match(/en/) &&
          model.match(/tiny|base|small|medium/)
        ) {
          model = `${model}.en`;
        }
      }

      config = {
        engine: "whisper",
        whisper: {
          model,
          temperature: 0.2,
          prompt: "",
          encoderProvider: "cpu",
          decoderProvider: "cpu",
        },
      };
      EnjoyApp.userSettings.set(UserSettingKeyEnum.ECHOGARDEN, config);
    }
    setEchogardenSttConfig(config);
  };

  const handleSetEchogardenSttConfig = async (
    config: EchogardenSttConfigType
  ) => {
    return EnjoyApp.userSettings
      .set(UserSettingKeyEnum.ECHOGARDEN, config)
      .then(() => {
        setEchogardenSttConfig(config);
      });
  };

  useEffect(() => {
    refreshGptProviders();
  }, [channels]);

  useEffect(() => {
    refreshTtsProviders();
  }, []);

  useEffect(() => {
    if (db.state !== "connected") return;

    fetchSettings();
  }, [db.state]);

  useEffect(() => {
    if (db.state !== "connected") return;
    if (!libraryPath) return;
  }, [db.state, libraryPath]);

  const handleSetSttEngine = async (name: SttEngineOptionEnum) => {
    setSttEngine(name);
    return EnjoyApp.userSettings.set(UserSettingKeyEnum.STT_ENGINE, name);
  };

  const fetchSettings = async () => {
    const _sttEngine = await EnjoyApp.userSettings.get(
      UserSettingKeyEnum.STT_ENGINE
    );
    if (_sttEngine) {
      setSttEngine(_sttEngine);
    }

    // Channels: new storage plus migration from the legacy single `openai` key.
    let _channels: Record<string, LlmChannelConfig> =
      (await EnjoyApp.userSettings.get(UserSettingKeyEnum.AI_CHANNELS)) || {};
    const legacyOpenai = await EnjoyApp.userSettings.get(
      UserSettingKeyEnum.OPENAI
    );
    if (!_channels.openai && legacyOpenai) {
      _channels = { ..._channels, openai: legacyOpenai };
      await EnjoyApp.userSettings
        .set(UserSettingKeyEnum.AI_CHANNELS, _channels)
        .catch(() => {});
    }
    setChannels(_channels);

    const savedGptEngine = await EnjoyApp.userSettings.get(
      UserSettingKeyEnum.GPT_ENGINE
    );
    const _gptEngine = migrateGptEngine(savedGptEngine);
    if (_gptEngine) {
      if (
        !_gptEngine.models ||
        typeof _gptEngine.models !== "object" ||
        !_gptEngine.models.default
      ) {
        _gptEngine.models = { ...(_gptEngine.models || {}), default: "gpt-6.2-sol" };
      }
      if (JSON.stringify(_gptEngine) !== JSON.stringify(savedGptEngine)) {
        await EnjoyApp.userSettings
          .set(UserSettingKeyEnum.GPT_ENGINE, _gptEngine)
          .catch(() => {});
      }
      setGptEngine(_gptEngine);
    } else if (_channels.openai?.key) {
      const engine = {
        name: "openai",
        models: {
          default: "gpt-6.2-sol",
        },
      };
      EnjoyApp.userSettings
        .set(UserSettingKeyEnum.GPT_ENGINE, engine)
        .then(() => {
          setGptEngine(engine);
        });
    } else {
      const engine = {
        name: "enjoyai",
        models: {
          default: "gpt-6.2-sol",
        },
      };
      EnjoyApp.userSettings
        .set(UserSettingKeyEnum.GPT_ENGINE, engine)
        .then(() => {
          setGptEngine(engine);
        });
    }

    refreshEchogardenSttConfig();
    refreshTtsConfig();
  };

  const handleSetChannel = async (
    providerId: string,
    config: LlmChannelConfig
  ) => {
    const next = {
      ...channels,
      [providerId]: {
        ...(channels[providerId] || {}),
        ...config,
      },
    };
    setChannels(next);
    await EnjoyApp.userSettings.set(UserSettingKeyEnum.AI_CHANNELS, next);
    if (providerId === "openai") {
      // Keep legacy key updated for TTS / backward compatibility.
      await EnjoyApp.userSettings
        .set(UserSettingKeyEnum.OPENAI, config)
        .catch(() => {});
    }
  };

  const currentGptEngine: GptEngineSettingType = (() => {
    const engine = gptEngine || {
      name: "enjoyai",
      models: { default: "gpt-6.2-sol" },
    };
    if (engine.name === "enjoyai") {
      return {
        ...engine,
        key: user?.accessToken,
        baseUrl: `${apiUrl}/api/ai`,
      };
    }
    const channel = resolveChannelConfig(gptProviders, channels, engine.name);
    return {
      ...engine,
      key: channel.key,
      baseUrl: channel.baseUrl,
    };
  })();

  return (
    <AISettingsProviderContext.Provider
      value={{
        setGptEngine: (engine: GptEngineSettingType) => {
          EnjoyApp.userSettings
            .set(UserSettingKeyEnum.GPT_ENGINE, engine)
            .then(() => {
              setGptEngine(engine);
            });
        },
        currentGptEngine,
        openai,
        setOpenai: (config: LlmProviderType) =>
          handleSetChannel("openai", config),
        channels,
        setChannel: handleSetChannel,
        getChannelConfig,
        echogardenSttConfig,
        setEchogardenSttConfig: (config: EchogardenSttConfigType) =>
          handleSetEchogardenSttConfig(config),
        sttEngine,
        setSttEngine: (name: SttEngineOptionEnum) => handleSetSttEngine(name),
        ttsConfig,
        setTtsConfig: (config: TtsConfigType) => handleSetTtsConfig(config),
        gptProviders,
        ttsProviders,
      }}
    >
      {children}
    </AISettingsProviderContext.Provider>
  );
};
