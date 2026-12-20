import { t } from "i18next";
import { getModelInfo } from "@renderer/lib/llm-providers";
import {
  formatTokenCount,
  getContextWindowOptions,
  getModelContextWindow,
} from "@renderer/lib/context-window";
import { useForm } from "react-hook-form";
import {
  FormField,
  FormItem,
  FormLabel,
  FormControl,
  FormDescription,
  FormMessage,
  Input,
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
  Textarea,
} from "@renderer/components/ui";

export const ConversationFormGPT = (props: {
  conversation: Partial<ConversationType>;
  form: ReturnType<typeof useForm>;
  gptProviders: any;
}) => {
  const { form, gptProviders, conversation } = props;
  const engine = form.watch("engine") as string;
  const model = form.watch("configuration.model") as string;
  const provider = gptProviders?.[engine];
  const modelInfo = getModelInfo(gptProviders, engine, model);
  const contextWindowValue = form.watch("configuration.contextWindow") as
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
        name="engine"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("models.conversation.engine")}</FormLabel>
            <Select
              disabled={Boolean(conversation?.id)}
              onValueChange={(value) => {
                field.onChange(value);
                const models = gptProviders?.[value]?.models || [];
                const nextModel = models[0] || "";
                form.setValue("configuration.model", nextModel);
                const configured = form.getValues(
                  "configuration.contextWindow"
                );
                if (
                  typeof configured === "number" &&
                  configured >
                    getModelContextWindow(
                      getModelInfo(gptProviders, value, nextModel)
                    )
                ) {
                  form.setValue("configuration.contextWindow", undefined);
                }
              }}
              value={field.value}
            >
              <FormControl>
                <SelectTrigger>
                  <SelectValue placeholder={t("selectAiEngine")} />
                </SelectTrigger>
              </FormControl>
              <SelectContent>
                {Object.keys(gptProviders).map((key) => (
                  <SelectItem key={key} value={key}>
                    {gptProviders[key].name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FormDescription>
              {gptProviders[form.watch("engine")]?.description}
            </FormDescription>
            <FormMessage />
          </FormItem>
        )}
      />

      <FormField
        control={form.control}
        name="configuration.model"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("models.conversation.model")}</FormLabel>
            <Select
              onValueChange={(value) => {
                field.onChange(value);
                const configured = form.getValues(
                  "configuration.contextWindow"
                );
                if (
                  typeof configured === "number" &&
                  configured >
                    getModelContextWindow(
                      getModelInfo(gptProviders, engine, value)
                    )
                ) {
                  form.setValue("configuration.contextWindow", undefined);
                }
              }}
              value={field.value}
            >
              <FormControl>
                <SelectTrigger>
                  <SelectValue placeholder={t("selectAiModel")} />
                </SelectTrigger>
              </FormControl>
              <SelectContent>
                {(gptProviders[form.watch("engine")]?.models || []).map(
                  (option: string) => (
                    <SelectItem key={option} value={option}>
                      {option}
                    </SelectItem>
                  )
                )}
              </SelectContent>
            </Select>
            <FormMessage />
          </FormItem>
        )}
      />

      <FormField
        control={form.control}
        name="configuration.roleDefinition"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("models.conversation.roleDefinition")}</FormLabel>
            <Textarea
              placeholder={t("models.conversation.roleDefinitionPlaceholder")}
              className="h-64"
              {...field}
            />
            <FormMessage />
          </FormItem>
        )}
      />

      {gptProviders[engine]?.configurable.includes("temperature") &&
        modelInfo?.temperature !== false && (
        <FormField
          control={form.control}
          name="configuration.temperature"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("models.conversation.temperature")}</FormLabel>
              <Input
                type="number"
                min="0"
                max="1.0"
                step="0.1"
                value={field.value}
                onChange={(event) => {
                  field.onChange(
                    event.target.value ? parseFloat(event.target.value) : 0.0
                  );
                }}
              />
              <FormDescription>
                {t("models.conversation.temperatureDescription")}
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
      )}

      {gptProviders[engine]?.configurable.includes("reasoningEffort") &&
        (modelInfo?.reasoningEfforts || []).length > 0 && (
        <FormField
          control={form.control}
          name="configuration.reasoningEffort"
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
                  {(modelInfo?.reasoningEfforts || []).map((effort: string) => (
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

      {gptProviders[engine]?.configurable.includes("maxTokens") && (
        <FormField
          control={form.control}
          name="configuration.maxTokens"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("models.conversation.maxTokens")}</FormLabel>
              <Input
                type="number"
                min="1"
                value={field.value}
                onChange={(event) => {
                  if (!event.target.value) return;
                  field.onChange(parseInt(event.target.value));
                }}
              />
              <FormDescription>
                {t("models.conversation.maxTokensDescription")}
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
      )}

      {gptProviders[engine]?.configurable.includes("presencePenalty") &&
        modelInfo?.penalties !== false && (
        <FormField
          control={form.control}
          name="configuration.presencePenalty"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("models.conversation.presencePenalty")}</FormLabel>
              <Input
                type="number"
                min="-2"
                step="0.1"
                max="2"
                value={field.value}
                onChange={(event) => {
                  if (!event.target.value) return;
                  field.onChange(parseInt(event.target.value));
                }}
              />
              <FormDescription>
                {t("models.conversation.presencePenaltyDescription")}
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
      )}

      {gptProviders[engine]?.configurable.includes("frequencyPenalty") &&
        modelInfo?.penalties !== false && (
        <FormField
          control={form.control}
          name="configuration.frequencyPenalty"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("models.conversation.frequencyPenalty")}</FormLabel>
              <Input
                type="number"
                min="-2"
                step="0.1"
                max="2"
                value={field.value}
                onChange={(event) => {
                  if (!event.target.value) return;
                  field.onChange(parseInt(event.target.value));
                }}
              />
              <FormDescription>
                {t("models.conversation.frequencyPenaltyDescription")}
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
      )}

      {gptProviders[engine]?.configurable.includes("numberOfChoices") &&
        modelInfo?.choices !== false && (
        <FormField
          control={form.control}
          name="configuration.numberOfChoices"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("models.conversation.numberOfChoices")}</FormLabel>
              <Input
                type="number"
                min="1"
                step="1.0"
                value={field.value}
                onChange={(event) => {
                  field.onChange(
                    event.target.value ? parseInt(event.target.value) : 1.0
                  );
                }}
              />
              <FormDescription>
                {t("models.conversation.numberOfChoicesDescription")}
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
      )}

      <FormField
        control={form.control}
        name="configuration.contextWindow"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("models.conversation.contextWindow")}</FormLabel>
            <Select
              value={
                validContextWindow ? String(validContextWindow) : "__default__"
              }
              onValueChange={(value) =>
                field.onChange(
                  value === "__default__" ? undefined : Number(value)
                )
              }
            >
              <FormControl>
                <SelectTrigger data-testid="conversation-context-window-select">
                  <SelectValue />
                </SelectTrigger>
              </FormControl>
              <SelectContent>
                <SelectItem value="__default__">
                  {t("models.conversation.contextWindowModelDefault", {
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
              {t("models.conversation.contextWindowDescription")}
            </FormDescription>
            <FormMessage />
          </FormItem>
        )}
      />

      {gptProviders[engine]?.configurable.includes("baseUrl") && (
        <FormField
          control={form.control}
          name="configuration.baseUrl"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("models.conversation.baseUrl")}</FormLabel>
              <Input
                {...field}
                placeholder={t("models.conversation.baseUrlDescription")}
              />
              <FormMessage />
            </FormItem>
          )}
        />
      )}
    </>
  );
};
