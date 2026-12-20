import { t } from "i18next";
import { buildGptProviders } from "@renderer/lib/llm-providers";

export * from "@renderer/lib/llm-providers";

export const GPT_PROVIDERS = buildGptProviders((key: string) =>
  String(t(key))
);
