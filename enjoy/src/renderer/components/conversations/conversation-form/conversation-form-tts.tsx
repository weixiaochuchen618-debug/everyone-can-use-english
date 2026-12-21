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
  }, [engine, language]);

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
                onValueChange={field.onChange}
                defaultValue={field.value}
                value={field.value}
              >
                <FormControl>
                  <SelectTrigger>
                    <SelectValue placeholder={t("selectTtsModel")}>
                      {currentModel || undefined}
                    </SelectValue>
                  </SelectTrigger>
                </FormControl>
                <SelectContent>
                  {(
                    ttsProviders[form.watch("configuration.tts.engine")]
                      ?.models || []
                  ).map((model: string) => (
                    <SelectItem key={model} value={model}>
                      {model}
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
                onValueChange={field.onChange}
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
                <SelectContent>
                  {(
                    (form.watch("configuration.tts.engine") === "enjoyai"
                      ? ttsProviders.enjoyai.voices[
                          form.watch("configuration.tts.model").split("/")[0]
                        ]
                      : ttsProviders[form.watch("configuration.tts.engine")]
                          .voices) || []
                  ).map((voice: any) => {
                    if (typeof voice === "string") {
                      return (
                        <SelectItem key={voice} value={voice}>
                          <span className="capitalize">{voice}</span>
                        </SelectItem>
                      );
                    } else if (
                      voice.language ===
                      form.watch("configuration.tts.language")
                    ) {
                      return (
                        <SelectItem key={voice.value} value={voice.value}>
                          <span className="capitalize">{voice.label}</span>
                        </SelectItem>
                      );
                    }
                  })}
                </SelectContent>
              </Select>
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
