import { useForm } from "react-hook-form";
import {
  FormField,
  FormItem,
  FormLabel,
  FormControl,
  FormMessage,
  Input,
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@renderer/components/ui";
import { LANGUAGES } from "@/constants";
import {
  KOKORO_DEFAULT_SPEED,
  KOKORO_MODEL_V10,
  KOKORO_MODEL_V11,
  KOKORO_SPEED_MAX,
  KOKORO_SPEED_MIN,
  getDefaultKokoroVoice,
  languageForModel,
  modelForLanguage,
  normalizeKokoroSpeed,
} from "@/shared/kokoro";
import { t } from "i18next";
import { useContext, useEffect } from "react";
import { AISettingsProviderContext } from "@renderer/context";

const modelLabel = (model?: string): string => {
  if (model === KOKORO_MODEL_V11) return "kokoro/v1.1-zh (中文)";
  if (model === KOKORO_MODEL_V10) return "kokoro/v1.0 (English US)";
  return model || "";
};

export const TTSForm = (props: { form: ReturnType<typeof useForm> }) => {
  const { form } = props;
  const { ttsProviders } = useContext(AISettingsProviderContext);

  const engine = form.watch("config.tts.engine") as string;
  const language = form.watch("config.tts.language") as string;
  const currentModel = form.watch("config.tts.model") as string;
  const provider = ttsProviders?.[engine];
  const voicesByModel = Boolean(provider?.voicesByModel);
  const languageOptions =
    Array.isArray(provider?.languages) && provider.languages.length
      ? LANGUAGES.filter((lang: any) => provider.languages.includes(lang.code))
      : LANGUAGES;

  const firstVoiceForLanguage = (
    p: any,
    lang: string,
    model?: string
  ): string | undefined => {
    if (p?.voicesByModel) return getDefaultKokoroVoice(model, lang);
    const voices = p?.voices;
    if (!Array.isArray(voices)) return undefined;
    const matched = voices.find(
      (v: any) => typeof v === "object" && v && v.language === lang
    );
    if (matched) return matched.value;
    const plain = voices.find((v: any) => typeof v === "string");
    return plain || undefined;
  };

  const ensureVoiceForLanguage = (p: any, lang: string, model?: string) => {
    if (!p || !Array.isArray(p.voices)) return;
    const voices = p.voices;
    const currentVoice = form.getValues("config.tts.voice") as string;
    const valid =
      typeof currentVoice === "string" &&
      voices.some((v: any) => {
        if (typeof v === "string") return v === currentVoice;
        if (v?.value !== currentVoice) return false;
        if (p.voicesByModel && v?.model !== model) return false;
        return !v.language || v.language === lang;
      });
    if (valid) return;
    const next = firstVoiceForLanguage(p, lang, model);
    if (next) {
      form.setValue("config.tts.voice", next, {
        shouldValidate: true,
        shouldDirty: true,
      });
    }
  };

  // Radix Select resets its value to "" when the selected value is no longer
  // present after a provider change (e.g. switching from EnjoyAI to Kokoro).
  // Normalize model/language/voice/speed in an effect so it runs after the
  // new Select items have been registered.
  useEffect(() => {
    const p = ttsProviders?.[engine];
    if (!p) return;
    if (p.voicesByModel) {
      // Kokoro: language determines the model (zh-CN -> v1.1-zh, en-US -> v1.0).
      const languages: string[] = Array.isArray(p.languages)
        ? p.languages
        : [];
      let nextLanguage = form.getValues("config.tts.language") as string;
      if (languages.length && !languages.includes(nextLanguage)) {
        nextLanguage = languages[0];
        form.setValue("config.tts.language", nextLanguage, {
          shouldValidate: true,
          shouldDirty: true,
        });
      }
      const nextModel = modelForLanguage(nextLanguage);
      if (form.getValues("config.tts.model") !== nextModel) {
        form.setValue("config.tts.model", nextModel, {
          shouldValidate: true,
          shouldDirty: true,
        });
      }
      if ((p.configurable || []).includes("speed")) {
        const currentSpeed = form.getValues("config.tts.speed");
        if (
          currentSpeed === undefined ||
          currentSpeed === null ||
          currentSpeed === "" ||
          !Number.isFinite(Number(currentSpeed))
        ) {
          form.setValue("config.tts.speed", KOKORO_DEFAULT_SPEED, {
            shouldValidate: true,
            shouldDirty: true,
          });
        }
      }
      ensureVoiceForLanguage(p, nextLanguage, nextModel);
      return;
    }

    const models: string[] = Array.isArray(p.models) ? p.models : [];
    const current = form.getValues("config.tts.model") as string;
    if (models.length && !models.includes(current)) {
      form.setValue("config.tts.model", models[0], {
        shouldValidate: true,
        shouldDirty: true,
      });
    }
    let nextLanguage = form.getValues("config.tts.language") as string;
    if (
      Array.isArray(p.languages) &&
      p.languages.length &&
      !p.languages.includes(nextLanguage)
    ) {
      nextLanguage = p.languages[0];
      form.setValue("config.tts.language", nextLanguage, {
        shouldValidate: true,
        shouldDirty: true,
      });
    }
    if ((p.configurable || []).includes("speed")) {
      const currentSpeed = form.getValues("config.tts.speed");
      if (
        currentSpeed === undefined ||
        currentSpeed === null ||
        currentSpeed === "" ||
        !Number.isFinite(Number(currentSpeed))
      ) {
        form.setValue("config.tts.speed", KOKORO_DEFAULT_SPEED, {
          shouldValidate: true,
          shouldDirty: true,
        });
      }
    }
    ensureVoiceForLanguage(p, nextLanguage);
  }, [engine, language, currentModel]);

  const currentVoice = form.watch("config.tts.voice") as string;
  // Radix SelectValue can show the placeholder after values are changed
  // programmatically (the option text isn't registered until opened), so
  // resolve the selected label ourselves.
  const currentModelLabel = modelLabel(currentModel);
  const currentVoiceLabel = (() => {
    if (!currentVoice) return undefined;
    const p = ttsProviders?.[engine];
    if (!p) return currentVoice;
    if (Array.isArray(p.voices)) {
      const found = p.voices.find(
        (v: any) => typeof v === "object" && v?.value === currentVoice
      );
      return found ? found.label : currentVoice;
    }
    if (p.voices && typeof p.voices === "object") {
      const prefix = String(currentModel || "").split("/")[0];
      const list = p.voices[prefix] || [];
      const found = list.find((v: any) =>
        typeof v === "string" ? v === currentVoice : v?.value === currentVoice
      );
      if (typeof found === "string") return found;
      return found?.label || currentVoice;
    }
    return currentVoice;
  })();

  const voiceOptions = (() => {
    const source =
      (engine === "enjoyai"
        ? ttsProviders.enjoyai.voices[String(currentModel || "").split("/")[0]]
        : provider?.voices) || [];
    if (!Array.isArray(source)) return [];
    return source.filter((voice: any) => {
      if (typeof voice === "string") return true;
      if (provider?.voicesByModel && voice?.model !== currentModel) return false;
      return voice?.language === language;
    });
  })();
  const supportsSpeed = Boolean(
    (provider?.configurable || []).includes("speed")
  );

  return (
    <>
      <FormField
        control={form.control}
        name="config.tts.engine"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("tts.engine")}</FormLabel>
            <Select
              required
              onValueChange={field.onChange}
              value={field.value as string}
            >
              <FormControl>
                <SelectTrigger>
                  <SelectValue placeholder={t("selectTtsEngine")} />
                </SelectTrigger>
              </FormControl>
              <SelectContent>
                {Object.keys(ttsProviders).map((key) => (
                  <SelectItem key={key} value={key}>
                    {ttsProviders[key].name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={form.control}
        name="config.tts.model"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("tts.model")}</FormLabel>
            <Select
              required
              onValueChange={(value) => {
                field.onChange(value);
                if (voicesByModel) {
                  const nextLanguage = languageForModel(value);
                  form.setValue("config.tts.language", nextLanguage, {
                    shouldValidate: true,
                    shouldDirty: true,
                  });
                  form.setValue(
                    "config.tts.voice",
                    getDefaultKokoroVoice(value, nextLanguage),
                    { shouldValidate: true, shouldDirty: true }
                  );
                }
              }}
              value={field.value as string}
            >
              <FormControl>
                <SelectTrigger>
                  <SelectValue placeholder={t("selectTtsModel")}>
                    {currentModelLabel}
                  </SelectValue>
                </SelectTrigger>
              </FormControl>
              <SelectContent>
                {(
                  ttsProviders[form.watch("config.tts.engine") as string]
                    ?.models || []
                ).map((model: string) => (
                  <SelectItem key={model} value={model}>
                    {modelLabel(model)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FormMessage />
          </FormItem>
        )}
      />

      <FormField
        control={form.control}
        name="config.tts.language"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("tts.language")}</FormLabel>
            <Select
              required
              value={field.value as string}
              onValueChange={(value) => {
                field.onChange(value);
                if (voicesByModel) {
                  const nextModel = modelForLanguage(value);
                  form.setValue("config.tts.model", nextModel, {
                    shouldValidate: true,
                    shouldDirty: true,
                  });
                  form.setValue(
                    "config.tts.voice",
                    getDefaultKokoroVoice(nextModel, value),
                    { shouldValidate: true, shouldDirty: true }
                  );
                }
              }}
            >
              <SelectTrigger className="text-xs">
                <SelectValue placeholder={t("selectTtsLanguage")} />
              </SelectTrigger>
              <SelectContent>
                {languageOptions.map((lang: any) => (
                  <SelectItem
                    className="text-xs"
                    value={lang.code}
                    key={lang.code}
                  >
                    {lang.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FormMessage />
          </FormItem>
        )}
      />

      <FormField
        control={form.control}
        name="config.tts.voice"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("tts.voice")}</FormLabel>
            <Select
              required
              onValueChange={field.onChange}
              value={field.value as string}
            >
              <FormControl>
                <SelectTrigger>
                  <SelectValue placeholder={t("selectTtsVoice")}>
                    {currentVoiceLabel}
                  </SelectValue>
                </SelectTrigger>
              </FormControl>
              <SelectContent className="max-h-72">
                {voiceOptions.map((voice: any) =>
                  typeof voice === "string" ? (
                    <SelectItem key={voice} value={voice}>
                      <span className="capitalize">{voice}</span>
                    </SelectItem>
                  ) : (
                    <SelectItem key={voice.value} value={voice.value}>
                      <span className="capitalize">{voice.label}</span>
                    </SelectItem>
                  )
                )}
              </SelectContent>
            </Select>
            <FormMessage />
          </FormItem>
        )}
      />

      {supportsSpeed && (
        <FormField
          control={form.control}
          name="config.tts.speed"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("tts.speed")}</FormLabel>
              <FormControl>
                <Input
                  data-testid="tts-speed-input"
                  type="number"
                  min={KOKORO_SPEED_MIN}
                  max={KOKORO_SPEED_MAX}
                  step={0.05}
                  value={field.value ?? ""}
                  onChange={(event) =>
                    field.onChange(
                      event.target.value === ""
                        ? undefined
                        : Number(event.target.value)
                    )
                  }
                  onBlur={() => {
                    field.onBlur();
                    field.onChange(normalizeKokoroSpeed(field.value));
                  }}
                />
              </FormControl>
              <p className="text-xs text-muted-foreground">
                {t("tts.speedHint")}
              </p>
              <FormMessage />
            </FormItem>
          )}
        />
      )}
    </>
  );
};
