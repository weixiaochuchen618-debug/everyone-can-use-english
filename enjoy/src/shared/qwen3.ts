// Shared constants for the optional local Qwen3-TTS 0.6B engine.
// The Python runtime and model weights are provisioned per user (not tracked in git,
// not bundled in the installer) under %APPDATA%/Enjoy/qwen3-tts.

export const QWEN3_ENGINE = "qwen3";
export const QWEN3_MODEL = "qwen3/0.6b-customvoice";
export const QWEN3_MODELS = [QWEN3_MODEL];
export const QWEN3_MODEL_ID = "Qwen3-TTS-12Hz-0.6B-CustomVoice";
export const QWEN3_MAX_TEXT_LENGTH = 2000;
export const QWEN3_SAMPLING_RATE = 24000;

export type Qwen3Voice = {
  value: string;
  label: string;
  language: string;
  gender: "female" | "male";
};

export const QWEN3_LANGUAGES = ["zh-CN", "en-US", "ja-JP", "ko-KR"];

export const QWEN3_DEFAULT_VOICE_BY_LANGUAGE: Record<string, string> = {
  "zh-CN": "Vivian",
  "en-US": "Ryan",
  "ja-JP": "Ono_Anna",
  "ko-KR": "Sohee",
};

export const QWEN3_VOICES: Qwen3Voice[] = [
  { value: "Vivian", label: "Vivian · 中文女声（通亮）", language: "zh-CN", gender: "female" },
  { value: "Serena", label: "Serena · 中文女声（温柔）", language: "zh-CN", gender: "female" },
  { value: "Uncle_Fu", label: "Uncle_Fu · 中文男声（醇厚）", language: "zh-CN", gender: "male" },
  { value: "Dylan", label: "Dylan · 中文男声（北京口音）", language: "zh-CN", gender: "male" },
  { value: "Eric", label: "Eric · 中文男声（四川口音）", language: "zh-CN", gender: "male" },
  { value: "Ryan", label: "Ryan · English (US) male", language: "en-US", gender: "male" },
  { value: "Aiden", label: "Aiden · English (US) male", language: "en-US", gender: "male" },
  { value: "Ono_Anna", label: "Ono_Anna · 日本語 female", language: "ja-JP", gender: "female" },
  { value: "Sohee", label: "Sohee · 한국어 female", language: "ko-KR", gender: "female" },
];

export const QWEN3_LANGUAGE_NAMES: Record<string, string> = {
  "zh-CN": "Chinese",
  "en-US": "English",
  "ja-JP": "Japanese",
  "ko-KR": "Korean",
};

export const normalizeQwen3Language = (language?: string): string =>
  QWEN3_LANGUAGES.includes(language || "") ? (language as string) : "zh-CN";

export const qwen3LanguageName = (language?: string): string =>
  QWEN3_LANGUAGE_NAMES[normalizeQwen3Language(language)];

export const qwen3VoicesForLanguage = (language?: string): Qwen3Voice[] => {
  const lang = normalizeQwen3Language(language);
  return QWEN3_VOICES.filter((voice) => voice.language === lang);
};

export const getDefaultQwen3Voice = (language?: string): string => {
  const lang = normalizeQwen3Language(language);
  return (
    qwen3VoicesForLanguage(lang).find(
      (voice) => voice.value === QWEN3_DEFAULT_VOICE_BY_LANGUAGE[lang]
    )?.value ||
    qwen3VoicesForLanguage(lang)[0]?.value ||
    "Vivian"
  );
};

export const resolveQwen3Voice = (voice?: string, language?: string): string => {
  const lang = normalizeQwen3Language(language);
  const voices = qwen3VoicesForLanguage(lang);
  if (voice && voices.some((item) => item.value === voice)) return voice;
  return getDefaultQwen3Voice(lang);
};

export const Qwen3VoiceLabel = (value?: string): string => {
  const found = QWEN3_VOICES.find((voice) => voice.value === value);
  return found ? found.label : value || "";
};
