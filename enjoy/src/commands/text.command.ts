import { ChatOpenAI } from "@langchain/openai";

export const textCommand = async (
  prompt: string,
  options: {
    key: string;
    modelName?: string;
    temperature?: number;
    baseUrl?: string;
    reasoningEffort?: string;
    systemPrompt?: string;
  }
): Promise<string> => {
  const { key, temperature, baseUrl, reasoningEffort } = options;
  let { modelName = "gpt-6.2-sol" } = options;

  const chatModel = new ChatOpenAI({
    openAIApiKey: key,
    modelName,
    ...(typeof temperature === "number" ? { temperature } : {}),
    ...(reasoningEffort
      ? { reasoningEffort: reasoningEffort as any }
      : {}),
    configuration: {
      baseURL: baseUrl,
    },
    cache: false,
    verbose: true,
    maxRetries: 1,
  });

  const response = await chatModel.invoke(prompt);

  return response.text;
};
