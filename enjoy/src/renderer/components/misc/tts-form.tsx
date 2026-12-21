import { useForm } from "react-hook-form";
import {
  FormField,
  FormItem,
  FormLabel,
  FormControl,
  FormMessage,
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@renderer/components/ui";
import { LANGUAGES } from "@/constants";
import { t } from "i18next";
import { useContext, useEffect } from "react";
import { AISettingsProviderContext } from "@renderer/context";

export const TTSForm = (props: { form: ReturnType<typeof useForm> }) => {
  const { form } = props;
  const { ttsProviders } = useContext(AISettingsProviderContext);

  const engine = form.watch("config.tts.engine") as string;
  const language = form.watch("config.tts.language") as string;
  const provider = ttsProviders?.[engine];
  const languageOptions =
    Array.isArray(provider?.languages) && provider.languages.length
      ? LANGUAGES.filter((lang: any) => provider.languages.includes(lang.code))
      : LANGUAGES;

  const firstVoiceForLanguage = (
    p: any,
    lang: string
  ): string | undefined => {
    const voices = p?.voices;
    if (!Array.isArray(voices)) return undefined;
    const matched = voices.find(
      (v: any) => typeof v === "object" && v && v.language === lang
    );
    if (matched) return matched.value;
    const plain = voices.find((v: any) => typeof v === "string");
    return plain || undefined;
  };

  const ensureVoiceForLanguage = (p: any, lang: string) => {
    if (!p || !Array.isArray(p.voices)) return;
    const voices = p.voices;
    const currentVoice = form.getValues("config.tts.voice") as string;
    const valid =
      typeof currentVoice === "string" &&
      voices.some((v: any) => {
        if (typeof v === "string") return v === currentVoice;
        return v?.value === currentVoice && (!v.language || v.language === lang);
      });
    if (valid) return;
    const next = firstVoiceForLanguage(p, lang);
    if (next) {
      form.setValue("config.tts.voice", next, {
        shouldValidate: true,
        shouldDirty: true,
      });
    }
  };

  // Radix Select resets its value to "" when the selected value is no longer
  // present after a provider change (e.g. switching from EnjoyAI to Kokoro).
  // Normalize model/language/voice in an effect so it runs after the new
  // Select items have been registered.
  useEffect(() => {
    const p = ttsProviders?.[engine];
    if (!p) return;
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
    ensureVoiceForLanguage(p, nextLanguage);
  }, [engine, language]);

  const currentModel = form.watch("config.tts.model") as string;
  const currentVoice = form.watch("config.tts.voice") as string;
  // Radix SelectValue can show the placeholder after values are changed
  // programmatically (the option text isn't registered until opened), so
  // resolve the selected label ourselves.
  const currentModelLabel = currentModel || undefined;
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
              onValueChange={field.onChange}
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
                    {model}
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
              onValueChange={field.onChange}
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
              <SelectContent>
                {(
                  (form.watch("config.tts.engine") === "enjoyai"
                    ? ttsProviders.enjoyai.voices[
                        (form.watch("config.tts.model") as string)?.split(
                          "/"
                        )?.[0]
                      ]
                    : ttsProviders[form.watch("config.tts.engine") as string]
                        ?.voices) || []
                ).map((voice: any) => {
                  if (typeof voice === "string") {
                    return (
                      <SelectItem key={voice} value={voice}>
                        <span className="capitalize">{voice}</span>
                      </SelectItem>
                    );
                  } else if (
                    voice.language === form.watch("config.tts.language")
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
    </>
  );
};
