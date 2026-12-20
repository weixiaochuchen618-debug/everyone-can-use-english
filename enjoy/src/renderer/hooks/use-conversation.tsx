import {
  AppSettingsProviderContext,
  AISettingsProviderContext,
} from "@renderer/context";
import { useContext } from "react";
import { ChatMessageHistory, BufferMemory } from "langchain/memory";
import { ConversationChain } from "langchain/chains";
import { ChatOpenAI } from "@langchain/openai";
import { ChatOllama } from "@langchain/ollama";
import {
  ChatPromptTemplate,
  MessagesPlaceholder,
} from "@langchain/core/prompts";
import { type LLMResult } from "@langchain/core/outputs";
import { v4 } from "uuid";
import { t } from "i18next";
import {
  buildChatOpenAiOptions,
  getModelInfo,
  migrateModelId,
} from "@renderer/lib/llm-providers";
import {
  computeHistoryTokenBudget,
  trimMessagesByTokens,
} from "@renderer/lib/context-window";
import { useSpeech } from "./use-speech";

export const useConversation = () => {
  const { EnjoyApp, user, apiUrl } = useContext(AppSettingsProviderContext);
  const { gptProviders, getChannelConfig } = useContext(
    AISettingsProviderContext
  );
  const { tts } = useSpeech();

  const pickLlm = (conversation: ConversationType) => {
    const {
      baseUrl,
      temperature,
      maxTokens,
      frequencyPenalty,
      presencePenalty,
      numberOfChoices,
      reasoningEffort,
    } = conversation.configuration;
    const engine = conversation.engine || "enjoyai";
    const model = migrateModelId(
      engine,
      conversation.configuration.model || "gpt-6.2-sol"
    );
    const modelInfo = getModelInfo(gptProviders, engine, model);
    const channel = getChannelConfig?.(engine) || {};
    const resolvedBaseUrl =
      baseUrl || channel.baseUrl || gptProviders?.[engine]?.baseUrl;

    if (engine === "enjoyai") {
      if (!user?.accessToken) {
        throw new Error(t("authorizationExpired"));
      }
      return new ChatOpenAI(
        buildChatOpenAiOptions({
          apiKey: user.accessToken,
          baseUrl: `${apiUrl}/api/ai`,
          model,
          modelInfo,
          temperature,
          maxCompletionTokens: maxTokens,
          frequencyPenalty,
          presencePenalty,
          numberOfChoices,
          reasoningEffort,
        })
      );
    }

    if (engine === "ollama") {
      return new ChatOllama({
        baseUrl:
          baseUrl ||
          channel.baseUrl ||
          gptProviders?.ollama?.baseUrl ||
          "http://localhost:11434",
        model,
        ...(modelInfo?.temperature !== false && typeof temperature === "number"
          ? { temperature }
          : {}),
        maxRetries: 2,
      });
    }

    if (!channel.key) {
      throw new Error(t("providerKeyRequired"));
    }

    return new ChatOpenAI(
      buildChatOpenAiOptions({
        apiKey: channel.key,
        baseUrl: resolvedBaseUrl,
        model,
        modelInfo,
        temperature,
        maxCompletionTokens: maxTokens,
        frequencyPenalty,
        presencePenalty,
        numberOfChoices,
        reasoningEffort,
      })
    );
  };

  const fetchChatHistory = async (
    conversation: ConversationType,
    input?: string
  ) => {
    const chatMessageHistory = new ChatMessageHistory();
    const { configuration } = conversation;
    const engine = conversation.engine || "enjoyai";
    const model = migrateModelId(
      engine,
      configuration.model || "gpt-6.2-sol"
    );
    const modelInfo = getModelInfo(gptProviders, engine, model);
    const budget = computeHistoryTokenBudget({
      modelInfo,
      contextWindow: configuration.contextWindow,
      maxOutputTokens: configuration.maxTokens,
      fixedPrompt: configuration.roleDefinition,
      input,
    });
    if (budget <= 0) return chatMessageHistory;

    // Fetch a generous recent window first, then trim by token budget.
    const candidates: MessageType[] = await EnjoyApp.messages.findAll({
      where: { conversationId: conversation.id },
      order: [["createdAt", "DESC"]],
      limit: 500,
    });
    const messages = trimMessagesByTokens(
      [...candidates].reverse(),
      (message) => message.content || "",
      budget
    );

    messages.forEach((message) => {
      if (message.role === "user") {
        chatMessageHistory.addUserMessage(message.content);
      } else if (message.role === "assistant") {
        chatMessageHistory.addAIMessage(message.content);
      }
    });

    return chatMessageHistory;
  };

  const chat = async (
    message: Partial<MessageType>,
    params: {
      conversation: ConversationType;
    }
  ): Promise<Partial<MessageType>[]> => {
    const { conversation } = params;

    if (conversation.type === "gpt") {
      return askGPT(message, params);
    } else if (conversation.type === "tts") {
      return askTTS(message, params);
    } else {
      return [];
    }
  };

  /*
   * Ask GPT
   * chat with GPT conversation
   * Use LLM to generate response
   */
  const askGPT = async (
    message: Partial<MessageType>,
    params: {
      conversation: ConversationType;
    }
  ): Promise<Partial<MessageType>[]> => {
    const { conversation } = params;
    const chatHistory = await fetchChatHistory(conversation, message.content);
    const memory = new BufferMemory({
      chatHistory,
      memoryKey: "history",
      returnMessages: true,
    });
    const prompt = ChatPromptTemplate.fromMessages([
      ["system" as MessageRoleEnum, conversation.configuration.roleDefinition],
      new MessagesPlaceholder("history"),
      ["human", "{input}"],
    ]);

    const llm = pickLlm(conversation);
    const chain = new ConversationChain({
      llm: llm as any,
      memory,
      prompt: prompt as any,
      verbose: true,
    });
    let response: LLMResult["generations"][0] = [];
    await chain.call({ input: message.content }, [
      {
        handleLLMEnd: async (output) => {
          response = output.generations[0];
        },
      },
    ]);

    const replies = response.map((r) => {
      return {
        id: v4(),
        content: r.text,
        role: "assistant" as MessageRoleEnum,
        conversationId: conversation.id,
      };
    });

    message.role = "user" as MessageRoleEnum;
    message.conversationId = conversation.id;

    await EnjoyApp.messages.createInBatch([message, ...replies]);

    return replies;
  };

  /*
   * Ask TTS
   * chat with TTS conversation
   * It reply with the same text
   * and create speech using TTS
   */
  const askTTS = async (
    message: Partial<MessageType>,
    params: {
      conversation: ConversationType;
    }
  ): Promise<Partial<MessageType>[]> => {
    const { conversation } = params;
    const reply: MessageType = {
      id: v4(),
      content: message.content,
      role: "assistant" as MessageRoleEnum,
      conversationId: conversation.id,
      speeches: [],
    };
    message.role = "user" as MessageRoleEnum;
    message.conversationId = conversation.id;

    const speech = await tts({
      sourceType: "Message",
      sourceId: reply.id,
      text: reply.content,
      configuration: conversation.configuration.tts,
    });
    await EnjoyApp.messages.createInBatch([message, reply]);

    reply.speeches = [speech];

    return [reply];
  };

  return {
    chat,
  };
};
