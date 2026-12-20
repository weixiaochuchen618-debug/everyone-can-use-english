import * as z from "zod";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { t } from "i18next";
import {
  Button,
  FormField,
  Form,
  FormItem,
  FormLabel,
  FormMessage,
  Input,
  toast,
  FormDescription,
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@renderer/components/ui";
import { AISettingsProviderContext } from "@renderer/context";
import { useContext, useEffect, useState } from "react";

export const OpenaiSettings = () => {
  const { gptProviders, channels, setChannel, getChannelConfig } = useContext(
    AISettingsProviderContext
  );
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState("openai");

  const provider = gptProviders?.[selected];
  const providers = Object.entries(gptProviders || {}).filter(
    ([id]) => id !== "enjoyai"
  );

  const openAiConfigSchema = z.object({
    key: z.string().optional(),
    baseUrl: z.string().optional(),
    models: z.string().optional(),
  });

  const form = useForm<z.infer<typeof openAiConfigSchema>>({
    resolver: zodResolver(openAiConfigSchema),
    defaultValues: {
      key: "",
      baseUrl: "",
      models: "",
    },
  });

  useEffect(() => {
    const channel = getChannelConfig?.(selected) || {};
    form.reset({
      key: channel.key || "",
      baseUrl: channels?.[selected]?.baseUrl || "",
      models: channel.models || "",
    });
    setEditing(false);
  }, [selected, channels]);

  useEffect(() => {
    if (gptProviders?.openai && !gptProviders[selected]) {
      setSelected("openai");
    }
  }, [gptProviders]);

  const onSubmit = async (data: z.infer<typeof openAiConfigSchema>) => {
    if (!setChannel) return;
    await setChannel(selected, {
      ...(channels?.[selected] || {}),
      key: data.key || "",
      baseUrl: data.baseUrl || "",
      models: data.models || "",
    });
    setEditing(false);
    toast.success(t("aiChannelSaved"));
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} data-testid="ai-channel-settings">
        <div className="flex items-start justify-between py-4">
          <div className="flex-1 min-w-0 pr-4">
            <div className="mb-2 font-medium">{t("aiChannels")}</div>
            <div className="text-sm text-muted-foreground space-y-3">
              <FormItem>
                <div className="flex items-center space-x-2">
                  <FormLabel className="min-w-max">
                    {t("aiChannel")}:
                  </FormLabel>
                  <Select
                    disabled={editing}
                    value={selected}
                    onValueChange={setSelected}
                  >
                    <SelectTrigger
                      className="min-w-fit"
                      data-testid="ai-channel-select"
                    >
                      <SelectValue placeholder={t("selectAiChannel")} />
                    </SelectTrigger>
                    <SelectContent>
                      {providers.map(([id, item]: [string, any]) => (
                        <SelectItem key={id} value={id}>
                          {item.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {provider?.description && (
                  <FormDescription>{provider.description}</FormDescription>
                )}
              </FormItem>

              <FormField
                control={form.control}
                name="key"
                render={({ field }) => (
                  <FormItem>
                    <div className="flex items-center space-x-2">
                      <FormLabel className="min-w-max">{t("key")}:</FormLabel>
                      <Input
                        disabled={!editing}
                        type="password"
                        placeholder={
                          provider?.requiresKey === false
                            ? t("optional")
                            : ""
                        }
                        value={field.value}
                        onChange={field.onChange}
                      />
                    </div>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="baseUrl"
                render={({ field }) => (
                  <FormItem>
                    <div className="flex items-center space-x-2">
                      <FormLabel className="min-w-max">
                        {t("baseUrl")}:
                      </FormLabel>
                      <Input
                        disabled={!editing}
                        placeholder={provider?.baseUrl || t("leaveEmptyToUseDefault")}
                        value={field.value}
                        onChange={field.onChange}
                      />
                    </div>
                    <FormDescription>
                      {t("openaiBaseUrlDescription")}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="models"
                render={({ field }) => (
                  <FormItem>
                    <div className="flex items-center space-x-2">
                      <FormLabel className="min-w-max">
                        {t("customModels")}:
                      </FormLabel>
                      <Input
                        disabled={!editing}
                        placeholder={(provider?.models || []).join(", ")}
                        value={field.value}
                        onChange={field.onChange}
                      />
                    </div>
                    <FormDescription>
                      {t("customModelsDescription")}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          </div>

          <div className="flex items-center space-x-2">
            <Button
              variant={editing ? "outline" : "secondary"}
              size="sm"
              type="reset"
              onClick={(event) => {
                event.preventDefault();
                if (editing) {
                  const channel = getChannelConfig?.(selected) || {};
                  form.reset({
                    key: channel.key || "",
                    baseUrl: channels?.[selected]?.baseUrl || "",
                    models: channel.models || "",
                  });
                }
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
