import { useForm } from "react-hook-form";
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Slider,
} from "@renderer/components/ui";
import { t } from "i18next";
import { useContext } from "react";
import { AISettingsProviderContext } from "@renderer/context";
import { getModelInfo } from "@renderer/lib/llm-providers";
import {
  formatTokenCount,
  getContextWindowOptions,
  getModelContextWindow,
} from "@renderer/lib/context-window";

export const GPTForm = (props: { form: ReturnType<typeof useForm> }) => {
  const { form } = props;
  const { gptProviders } = useContext(AISettingsProviderContext);
  const providers = gptProviders || {};
  const engine = form.watch("config.gpt.engine") as string;
  const model = form.watch("config.gpt.model") as string;
  const modelInfo = getModelInfo(providers, engine, model);

  const supportsTemperature = modelInfo?.temperature !== false;
  const supportsPenalties = modelInfo?.penalties !== false;
  const supportsChoices = modelInfo?.choices !== false;
  const reasoningEfforts = modelInfo?.reasoningEfforts || [];
  const contextWindowValue = form.watch("config.gpt.contextWindow") as
    | number
    | undefined;
  const modelContextWindow = getModelContextWindow(modelInfo);
  const contextWindowOptions = getContextWindowOptions(modelInfo);
  const validContextWindow =
    typeof contextWindowValue === "number" &&
    contextWindowValue > 0 &&
    contextWindowValue <= modelContextWindow
      ? contextWindowValue
      : undefined;
  const customContextWindow =
    validContextWindow && !contextWindowOptions.includes(validContextWindow)
      ? validContextWindow
      : undefined;

  return (
    <>
      <FormField
        control={form.control}
        name="config.gpt.engine"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("gpt.engine")}</FormLabel>
            <Select
              required
              onValueChange={(value) => {
                field.onChange(value);
                const models = providers[value]?.models || [];
                const nextModel = models[0] || "";
                form.setValue("config.gpt.model", nextModel);
                const configured = form.getValues("config.gpt.contextWindow");
                if (
                  typeof configured === "number" &&
                  configured >
                    getModelContextWindow(
                      getModelInfo(providers, value, nextModel)
                    )
                ) {
                  form.setValue("config.gpt.contextWindow", undefined);
                }
              }}
              value={field.value as string}
            >
              <FormControl>
                <SelectTrigger>
                  <SelectValue placeholder={t("selectAiEngine")} />
                </SelectTrigger>
              </FormControl>
              <SelectContent>
                {Object.keys(providers).map((key) => (
                  <SelectItem key={key} value={key}>
                    {providers[key].name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FormDescription>
              {providers[field.value as string]?.description}
            </FormDescription>
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={form.control}
        name="config.gpt.model"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("gpt.model")}</FormLabel>
            <Select
              required
              onValueChange={(value) => {
                field.onChange(value);
                const configured = form.getValues(
                  "config.gpt.contextWindow"
                );
                if (
                  typeof configured === "number" &&
                  configured >
                    getModelContextWindow(
                      getModelInfo(providers, engine, value)
                    )
                ) {
                  form.setValue("config.gpt.contextWindow", undefined);
                }
              }}
              value={field.value as string}
            >
              <FormControl>
                <SelectTrigger>
                  <SelectValue placeholder={t("selectAiModel")} />
                </SelectTrigger>
              </FormControl>
              <SelectContent>
                {(providers[engine]?.models || []).map((option: string) => (
                  <SelectItem key={option} value={option}>
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FormMessage />
          </FormItem>
        )}
      />

      {supportsTemperature && (
        <FormField
          control={form.control}
          name="config.gpt.temperature"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("gpt.temperature")}</FormLabel>
              <div className="flex items-center space-x-1">
                <Slider
                  className="flex-1"
                  onValueChange={(value) => field.onChange(value[0])}
                  value={[field.value as number]}
                  min={0}
                  max={1}
                  step={0.1}
                />
                <span>{field.value as number}</span>
              </div>
              <FormDescription>
                {t("gpt.temperatureDescription")}
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
      )}

      {reasoningEfforts.length > 0 && (
        <FormField
          control={form.control}
          name="config.gpt.reasoningEffort"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("reasoningEffort")}</FormLabel>
              <Select
                value={field.value || "__default__"}
                onValueChange={(value) =>
                  field.onChange(value === "__default__" ? undefined : value)
                }
              >
                <FormControl>
                  <SelectTrigger>
                    <SelectValue placeholder={t("modelDefault")} />
                  </SelectTrigger>
                </FormControl>
                <SelectContent>
                  <SelectItem value="__default__">{t("modelDefault")}</SelectItem>
                  {reasoningEfforts.map((effort: string) => (
                    <SelectItem key={effort} value={effort}>
                      {effort}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FormDescription>
                {t("reasoningEffortDescription")}
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
      )}

      <FormField
        control={form.control}
        name="config.gpt.contextWindow"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("gpt.contextWindow")}</FormLabel>
            <Select
              value={validContextWindow ? String(validContextWindow) : "__default__"}
              onValueChange={(value) =>
                field.onChange(
                  value === "__default__" ? undefined : Number(value)
                )
              }
            >
              <FormControl>
                <SelectTrigger data-testid="gpt-context-window-select">
                  <SelectValue />
                </SelectTrigger>
              </FormControl>
              <SelectContent>
                <SelectItem value="__default__">
                  {t("gpt.contextWindowModelDefault", {
                    value: formatTokenCount(modelContextWindow),
                  })}
                </SelectItem>
                {contextWindowOptions.map((value) => (
                  <SelectItem key={value} value={String(value)}>
                    {formatTokenCount(value)} tokens
                  </SelectItem>
                ))}
                {customContextWindow && (
                  <SelectItem
                    key="custom"
                    value={String(customContextWindow)}
                  >
                    {formatTokenCount(customContextWindow)} tokens
                  </SelectItem>
                )}
              </SelectContent>
            </Select>
            <FormDescription>
              {t("gpt.contextWindowDescription")}
            </FormDescription>
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={form.control}
        name="config.gpt.maxCompletionTokens"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("gpt.maxCompletionTokens")}</FormLabel>
            <Input
              type="number"
              min="1"
              value={field.value ?? 2048}
              onChange={(event) => {
                if (!event.target.value) return;
                field.onChange(parseInt(event.target.value));
              }}
            />
            <FormDescription>
              {t("gpt.maxCompletionTokensDescription")}
            </FormDescription>
            <FormMessage />
          </FormItem>
        )}
      />
      {supportsPenalties && (
        <>
          <FormField
            control={form.control}
            name="config.gpt.presencePenalty"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("gpt.presencePenalty")}</FormLabel>
                <div className="flex items-center space-x-1">
                  <Slider
                    className="flex-1"
                    onValueChange={(value) => field.onChange(value[0])}
                    value={[field.value as number] || [0]}
                    min={-2}
                    max={2}
                    step={0.1}
                  />
                  <span>{(field.value as number) ?? 0}</span>
                </div>
                <FormDescription>
                  {t("gpt.presencePenaltyDescription")}
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="config.gpt.frequencyPenalty"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("gpt.frequencyPenalty")}</FormLabel>
                <div className="flex items-center space-x-1">
                  <Slider
                    className="flex-1"
                    onValueChange={(value) => field.onChange(value[0])}
                    value={[field.value as number] || [0]}
                    min={-2}
                    max={2}
                    step={0.1}
                  />
                  <span>{(field.value as number) ?? 0}</span>
                </div>
                <FormDescription>
                  {t("gpt.frequencyPenaltyDescription")}
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
        </>
      )}
      {supportsChoices && (
        <FormField
          control={form.control}
          name="config.gpt.numberOfChoices"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("gpt.numberOfChoices")}</FormLabel>
              <Input
                type="number"
                min="1"
                step="1.0"
                value={field.value ?? 1}
                onChange={(event) => {
                  field.onChange(
                    event.target.value ? parseInt(event.target.value) : 1.0
                  );
                }}
              />
              <FormDescription>
                {t("gpt.numberOfChoicesDescription")}
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
      )}
    </>
  );
};
