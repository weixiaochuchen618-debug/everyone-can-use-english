import { ChatOpenAI } from "@langchain/openai";
import { NOT_SUPPORT_JSON_FORMAT_MODELS } from "@/constants";
import { zodToJsonSchema } from "zod-to-json-schema";

export const jsonCommand = async (
  prompt: string,
  options: {
    key: string;
    modelName?: string;
    temperature?: number;
    baseUrl?: string;
    reasoningEffort?: string;
    schema: any;
  }
): Promise<any> => {
  const { key, temperature, baseUrl, schema, reasoningEffort } = options;
  let { modelName = "gpt-6.2-sol" } = options;

  if (NOT_SUPPORT_JSON_FORMAT_MODELS.indexOf(modelName) > -1) {
    modelName = "gpt-6.2-sol";
  }

  const chatModel = new ChatOpenAI({
    openAIApiKey: key,
    modelName,
    ...(typeof temperature === "number" ? { temperature } : {}),
    ...(reasoningEffort
      ? { reasoningEffort: reasoningEffort as any }
      : {}),
    modelKwargs: {
      response_format: {
        type: "json_object",
      },
    },
    configuration: {
      baseURL: baseUrl,
    },
    verbose: true,
    maxRetries: 1,
  });

  const structuredOutput = chatModel.withStructuredOutput(
    zodToJsonSchema(schema),
    {
      method: "jsonMode",
    }
  );

  const response = await structuredOutput.invoke(prompt);
  return response;
};
