import { t } from "i18next";
import { useEffect } from "react";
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

const modelLabel = (model?: string): string => {
  if (model === KOKORO_MODEL_V11) return "kokoro/v1.1-zh (中文)";
  if (model === KOKORO_MODEL_V10) return "kokoro/v1.0 (English US)";
  return model || "";
};

export const ConversationFormTTS = (props: {
  form: ReturnType<typeof useForm>;
  ttsProviders: any;
}) => {
  const { form, ttsProviders } = props;
  const engine = form.watch("configuration.tts.engine") as string;
  const language = form.watch("configuration.tts.language") as string;
  const currentModel = form.watch("configuration.tts.model") as string;
  const currentVoice = form.watch("configuration.tts.voice") as string;
  const provider = ttsProviders?.[engine];
  const voicesByModel = Boolean(provider?.voicesByModel);
  const languageOptions =
    Array.isArray(provider?.languages) && provider.languages.length
      ? LANGUAGES.filter((lang: any) => provider.languages.includes(lang.code))
      : LANGUAGES;

  // Normalize model/language/voice after a provider change. Running in an
  // effect avoids Radix Select clearing the freshly assigned value to ""
  // before the new Select items are registered.
  useEffect(() => {
    const p = ttsProviders?.[engine];
    if (!p) return;
    if (p.voicesByModel) {
      // Kokoro: language determines the model (zh-CN -> v1.1-zh, en-US -> v1.0).
      const languages: string[] = Array.isArray(p.languages)
        ? p.languages
        : [];
      let nextLanguage = form.getValues(
        "configuration.tts.language"
      ) as string;
      if (languages.length && !languages.includes(nextLanguage)) {
        nextLanguage = languages[0];
        form.setValue("configuration.tts.language", nextLanguage, {
          shouldValidate: true,
          shouldDirty: true,
        });
      }
      const nextModel = modelForLanguage(nextLanguage);
      if (form.getValues("configuration.tts.model") !== nextModel) {
        form.setValue("configuration.tts.model", nextModel, {
          shouldValidate: true,
          shouldDirty: true,
        });
      }
      if ((p.configurable || []).includes("speed")) {
        const currentSpeed = form.getValues("configuration.tts.speed");
        if (
          currentSpeed === undefined ||
          currentSpeed === null ||
          currentSpeed === "" ||
          !Number.isFinite(Number(currentSpeed))
        ) {
          form.setValue("configuration.tts.speed", KOKORO_DEFAULT_SPEED, {
            shouldValidate: true,
            shouldDirty: true,
          });
        }
      }
      const voices = Array.isArray(p.voices) ? p.voices : [];
      const currentVoiceValue = form.getValues(
        "configuration.tts.voice"
      ) as string;
      const valid = voices.some(
        (v: any) =>
          typeof v === "object" &&
          v?.value === currentVoiceValue &&
          v?.model === nextModel &&
          v?.language === nextLanguage
      );
      if (!valid) {
        form.setValue(
          "configuration.tts.voice",
          getDefaultKokoroVoice(nextModel, nextLanguage),
          { shouldValidate: true, shouldDirty: true }
        );
      }
      return;
    }

    const models: string[] = Array.isArray(p.models) ? p.models : [];
    const current = form.getValues("configuration.tts.model") as string;
    if (models.length && !models.includes(current)) {
      form.setValue("configuration.tts.model", models[0], {
        shouldValidate: true,
        shouldDirty: true,
      });
    }
    let nextLanguage = form.getValues("configuration.tts.language") as string;
    if (
      Array.isArray(p.languages) &&
      p.languages.length &&
      !p.languages.includes(nextLanguage)
    ) {
      nextLanguage = p.languages[0];
      form.setValue("configuration.tts.language", nextLanguage, {
        shouldValidate: true,
        shouldDirty: true,
      });
    }
    const voices = Array.isArray(p.voices) ? p.voices : [];
    const currentVoiceValue = form.getValues(
      "configuration.tts.voice"
    ) as string;
    const valid = voices.some((v: any) =>
      typeof v === "string"
        ? v === currentVoiceValue
        : v?.value === currentVoiceValue &&
          (!v.language || v.language === nextLanguage)
    );
    if (!valid) {
      const matched =
        voices.find(
          (v: any) => typeof v === "object" && v?.language === nextLanguage
        ) || voices.find((v: any) => typeof v === "string");
      if (matched) {
        form.setValue(
          "configuration.tts.voice",
          typeof matched === "string" ? matched : matched.value,
          { shouldValidate: true, shouldDirty: true }
        );
      }
    }
    if ((p.configurable || []).includes("speed")) {
      const currentSpeed = form.getValues("configuration.tts.speed");
      if (
        currentSpeed === undefined ||
        currentSpeed === null ||
        currentSpeed === "" ||
        !Number.isFinite(Number(currentSpeed))
      ) {
        form.setValue("configuration.tts.speed", KOKORO_DEFAULT_SPEED, {
          shouldValidate: true,
          shouldDirty: true,
        });
      }
    }
  }, [engine, language, currentModel]);

  const currentVoiceLabel = (() => {
    if (!currentVoice) return undefined;
    if (!provider) return currentVoice;
    if (Array.isArray(provider.voices)) {
      const found = provider.voices.find(
        (v: any) => typeof v === "object" && v?.value === currentVoice
      );
      return found ? found.label : currentVoice;
    }
    if (provider.voices && typeof provider.voices === "object") {
      const prefix = String(currentModel || "").split("/")[0];
      const list = provider.voices[prefix] || [];
      const found = list.find((v: any) =>
        typeof v === "string" ? v === currentVoice : v?.value === currentVoice
      );
      if (typeof found === "string") return found;
      return found?.label || currentVoice;
    }
    return currentVoice;
  })();

  const voiceSource =
    (engine === "enjoyai"
      ? ttsProviders.enjoyai.voices[String(currentModel || "").split("/")[0]]
      : provider?.voices) || [];
  const voiceOptions = Array.isArray(voiceSource)
    ? voiceSource.filter((voice: any) => {
        if (typeof voice === "string") return true;
        if (provider?.voicesByModel && voice?.model !== currentModel)
          return false;
        return voice?.language === language;
      })
    : [];
  const supportsSpeed = Boolean(
    (provider?.configurable || []).includes("speed")
  );

  return (
    <>
      <FormField
        control={form.control}
        name="configuration.tts.engine"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("models.conversation.ttsEngine")}</FormLabel>
            <Select
              onValueChange={field.onChange}
              defaultValue={field.value}
              value={field.value}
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

      {ttsProviders[
        form.watch("configuration.tts.engine")
      ]?.configurable?.includes("model") && (
        <FormField
          control={form.control}
          name="configuration.tts.model"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("models.conversation.ttsModel")}</FormLabel>
              <Select
                onValueChange={(value) => {
                  field.onChange(value);
                  if (voicesByModel) {
                    const nextLanguage = languageForModel(value);
                    form.setValue("configuration.tts.language", nextLanguage, {
                      shouldValidate: true,
                      shouldDirty: true,
                    });
                    form.setValue(
                      "configuration.tts.voice",
                      getDefaultKokoroVoice(value, nextLanguage),
                      { shouldValidate: true, shouldDirty: true }
                    );
                  }
                }}
                defaultValue={field.value}
                value={field.value}
              >
                <FormControl>
                  <SelectTrigger>
                    <SelectValue placeholder={t("selectTtsModel")}>
                      {modelLabel(currentModel) || undefined}
                    </SelectValue>
                  </SelectTrigger>
                </FormControl>
                <SelectContent>
                  {(
                    ttsProviders[form.watch("configuration.tts.engine")]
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
      )}

      {ttsProviders[
        form.watch("configuration.tts.engine")
      ]?.configurable?.includes("language") && (
        <FormField
          control={form.control}
          name="configuration.tts.language"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("models.conversation.ttsLanguage")}</FormLabel>
              <Select
                onValueChange={(value) => {
                  field.onChange(value);
                  if (voicesByModel) {
                    const nextModel = modelForLanguage(value);
                    form.setValue("configuration.tts.model", nextModel, {
                      shouldValidate: true,
                      shouldDirty: true,
                    });
                    form.setValue(
                      "configuration.tts.voice",
                      getDefaultKokoroVoice(nextModel, value),
                      { shouldValidate: true, shouldDirty: true }
                    );
                  }
                }}
                defaultValue={field.value}
                value={field.value}
              >
                <FormControl>
                  <SelectTrigger>
                    <SelectValue placeholder={t("selectTtsLanguage")} />
                  </SelectTrigger>
                </FormControl>
                <SelectContent>
                  {languageOptions.map((lang: any) => (
                    <SelectItem key={lang.code} value={lang.code}>
                      {lang.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FormMessage />
            </FormItem>
          )}
        />
      )}

      {ttsProviders[
        form.watch("configuration.tts.engine")
      ]?.configurable?.includes("voice") && (
        <FormField
          control={form.control}
          name="configuration.tts.voice"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("models.conversation.ttsVoice")}</FormLabel>
              <Select
                onValueChange={field.onChange}
                defaultValue={field.value}
                value={field.value}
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
      )}

      {supportsSpeed && (
        <FormField
          control={form.control}
          name="configuration.tts.speed"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("tts.speed")}</FormLabel>
              <FormControl>
                <Input
                  data-testid="conversation-tts-speed-input"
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

      {ttsProviders[
        form.watch("configuration.tts.engine")
      ]?.configurable.includes("baseUrl") && (
        <FormField
          control={form.control}
          name="configuration.tts.baseUrl"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("models.conversation.ttsBaseUrl")}</FormLabel>
              <Input
                {...field}
                placeholder={t("models.conversation.ttsBaseUrlDescription")}
              />
              <FormMessage />
            </FormItem>
          )}
        />
      )}
    </>
  );
};
