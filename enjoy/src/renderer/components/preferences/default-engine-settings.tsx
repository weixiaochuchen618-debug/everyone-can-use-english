import * as z from "zod";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { t } from "i18next";
import {
  Select,
  SelectTrigger,
  SelectContent,
  SelectItem,
  SelectValue,
  toast,
  Form,
  Button,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@renderer/components/ui";
import { AISettingsProviderContext } from "@renderer/context";
import { useContext, useState } from "react";
import { GPT_PROVIDERS, getProviderModelIds } from "@renderer/components";

export const DefaultEngineSettings = () => {
  const { currentGptEngine, setGptEngine, gptProviders, getChannelConfig } =
    useContext(AISettingsProviderContext);
  const [editing, setEditing] = useState(false);
  const providers = gptProviders || GPT_PROVIDERS;

  const gptEngineSchema = z
    .object({
      name: z.string().min(1),
      models: z.object({
        default: z.string(),
        lookup: z.string().optional(),
        translate: z.string().optional(),
        analyze: z.string().optional(),
        extractStory: z.string().optional(),
      }),
    })
    .required();

  const form = useForm<z.infer<typeof gptEngineSchema>>({
    resolver: zodResolver(gptEngineSchema),
    values: {
      name: currentGptEngine.name,
      models: currentGptEngine.models || {},
    },
  });

  const modelOptions = (providerId: string = form.watch("name")) => {
    const channel = getChannelConfig?.(providerId);
    return getProviderModelIds(providers, providerId, channel?.models);
  };

  const handleEngineChange = (value: string) => {
    const providerRequiresKey = providers[value]?.requiresKey !== false;
    if (providerRequiresKey && !getChannelConfig?.(value)?.key) {
      toast.warning(t("providerKeyRequired"));
      return;
    }
    form.setValue("name", value);
    const options = modelOptions(value);
    form.setValue("models.default", options[0] || "");
    form.setValue("models.lookup", "");
    form.setValue("models.translate", "");
    form.setValue("models.analyze", "");
    form.setValue("models.extractStory", "");
  };

  const onSubmit = async (data: z.infer<typeof gptEngineSchema>) => {
    const { name } = data;
    const options = modelOptions(name);
    if (!options.length) {
      toast.warning(t("providerKeyRequired"));
      return;
    }

    const models: any = { ...data.models };
    Object.keys(models).forEach((key) => {
      if (models[key] && !options.includes(models[key])) {
        delete models[key];
      }
    });
    if (!models.default || !options.includes(models.default)) {
      models.default = options[0];
    }

    setGptEngine({ name, models } as GptEngineSettingType);
    setEditing(false);
  };

  const provider = providers[form.watch("name")];

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        data-testid="default-engine-settings"
      >
        <div className="flex items-start justify-between py-4">
          <div className="">
            <div className="flex items-center mb-2">
              <span>{t("defaultAiEngine")}</span>
            </div>
            <div className="text-sm text-muted-foreground space-y-3">
              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <div className="flex items-center space-x-2">
                      <FormLabel className="min-w-max">
                        {t("aiEngine")}:
                      </FormLabel>
                      <Select
                        value={field.value}
                        disabled={!editing}
                        onValueChange={handleEngineChange}
                      >
                        <SelectTrigger
                          className="min-w-fit"
                          data-testid="ai-engine-select"
                        >
                          <SelectValue
                            placeholder={t("defaultAiEngine")}
                          ></SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {Object.entries(providers).map(
                            ([key, item]: [string, any]) => (
                              <SelectItem key={key} value={key}>
                                {item.name}
                              </SelectItem>
                            )
                          )}
                        </SelectContent>
                      </Select>
                    </div>
                    <FormMessage />
                    <div className="text-xs text-muted-foreground">
                      {provider?.description}
                    </div>
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="models.default"
                render={({ field }) => (
                  <FormItem>
                    <div className="flex items-center space-x-2">
                      <FormLabel className="min-w-max">
                        {t("defaultAiModel")}:
                      </FormLabel>
                      <Select
                        value={field.value}
                        disabled={!editing}
                        onValueChange={field.onChange}
                      >
                        <SelectTrigger
                          className="min-w-fit"
                          data-testid="ai-default-model-select"
                        >
                          <SelectValue
                            placeholder={t("defaultAiModel")}
                          ></SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {modelOptions().map((model: string) => (
                            <SelectItem key={model} value={model}>
                              {model}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </FormItem>
                )}
              />
              {editing && (
                <>
                  {(
                    [
                      ["lookup", "lookupAiModel"],
                      ["translate", "translateAiModel"],
                      ["analyze", "analyzeAiModel"],
                      ["extractStory", "extractStoryAiModel"],
                    ] as const
                  ).map(([modelKey, labelKey]) => (
                    <FormField
                      key={modelKey}
                      control={form.control}
                      name={`models.${modelKey}` as any}
                      render={({ field }) => (
                        <FormItem>
                          <div className="flex items-center space-x-2">
                            <FormLabel className="min-w-max">
                              {t(labelKey)}:
                            </FormLabel>
                            <Select
                              value={field.value}
                              disabled={!editing}
                              onValueChange={field.onChange}
                            >
                              <SelectTrigger className="min-w-fit">
                                <SelectValue
                                  placeholder={t("leaveEmptyToUseDefault")}
                                ></SelectValue>
                              </SelectTrigger>
                              <SelectContent>
                                {modelOptions().map((model: string) => (
                                  <SelectItem key={model} value={model}>
                                    {model}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        </FormItem>
                      )}
                    />
                  ))}
                </>
              )}
            </div>
          </div>

          <div className="flex items-center space-x-2">
            <Button
              variant={editing ? "outline" : "secondary"}
              size="sm"
              type="reset"
              onClick={(event) => {
                event.preventDefault();
                form.reset();
                setEditing(!editing);
              }}
            >
              {editing ? t("cancel") : t("edit")}
            </Button>
            <Button className={editing ? "" : "hidden"} size="sm" type="submit">
              {t("save")}
            </Button>
          </div>
        </div>
      </form>
    </Form>
  );
};
