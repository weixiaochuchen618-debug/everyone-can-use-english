// Shared constants for the bundled local Kokoro TTS engine.
// Model weights/voices are shipped under kokoro-worker/models (not tracked in git).

export const KOKORO_ENGINE = "kokoro";

// Two local checkpoints bundled with the app:
// - v1.1-zh: Chinese-specialised model (100 Mandarin voices).
// - v1.0:   multilingual model, used for English with its 20 American English voices.
export const KOKORO_MODEL_V11 = "kokoro/v1.1-zh";
export const KOKORO_MODEL_V10 = "kokoro/v1.0";
/** Default model (Chinese). */
export const KOKORO_MODEL = KOKORO_MODEL_V11;
export const KOKORO_MODELS = [KOKORO_MODEL_V11, KOKORO_MODEL_V10];
export const KOKORO_MODEL_ID = "onnx-community/Kokoro-82M-v1.1-zh-ONNX";
export const KOKORO_MODEL_ID_V10 = "onnx-community/Kokoro-82M-v1.0-ONNX";
export const KOKORO_MAX_TEXT_LENGTH = 5000;
export const KOKORO_SAMPLING_RATE = 24000;
export const KOKORO_SPEED_MIN = 0.5;
export const KOKORO_SPEED_MAX = 2;
export const KOKORO_DEFAULT_SPEED = 1;

export const normalizeKokoroSpeed = (value?: number | string | null): number => {
  const n = Number(value);
  if (!Number.isFinite(n)) return KOKORO_DEFAULT_SPEED;
  return Math.max(KOKORO_SPEED_MIN, Math.min(KOKORO_SPEED_MAX, n));
};

export type KokoroVoice = {
  value: string;
  label: string;
  language: string;
  gender: "female" | "male";
  model: string;
};

export const KOKORO_LANGUAGES = ["zh-CN", "en-US"];

export const KOKORO_DEFAULT_VOICE_BY_LANGUAGE: Record<string, string> = {
  "zh-CN": "zf_001",
  "en-US": "af_heart",
};

export const isKokoroModel = (model?: string): boolean =>
  KOKORO_MODELS.includes(model || "");

/** Language drives the model: Chinese -> v1.1-zh, English -> v1.0. */
export const modelForLanguage = (language?: string): string =>
  language === "en-US" || language === "en-GB"
    ? KOKORO_MODEL_V10
    : KOKORO_MODEL_V11;

export const languageForModel = (model?: string): string =>
  model === KOKORO_MODEL_V10 ? "en-US" : "zh-CN";

export const getDefaultKokoroVoice = (model?: string, language?: string): string => {
  const lang = language === "en-US" || language === "en-GB" ? "en-US" : "zh-CN";
  const resolvedModel = isKokoroModel(model) ? (model as string) : modelForLanguage(lang);
  const voices = KOKORO_VOICES.filter(
    (voice) => voice.model === resolvedModel && voice.language === lang
  );
  return (
    voices.find(
      (voice) => voice.value === KOKORO_DEFAULT_VOICE_BY_LANGUAGE[lang]
    )?.value ||
    voices[0]?.value ||
    KOKORO_DEFAULT_VOICE_BY_LANGUAGE["zh-CN"]
  );
};

export const kokoroVoicesForModel = (model?: string, language?: string): KokoroVoice[] =>
  KOKORO_VOICES.filter(
    (voice) =>
      (!model || voice.model === model) &&
      (!language || voice.language === language)
  );

export const KOKORO_VOICES: KokoroVoice[] = [
  { value: "zf_001", label: "中文女声 001", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_002", label: "中文女声 002", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_003", label: "中文女声 003", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_004", label: "中文女声 004", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_005", label: "中文女声 005", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_006", label: "中文女声 006", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_007", label: "中文女声 007", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_008", label: "中文女声 008", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_017", label: "中文女声 017", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_018", label: "中文女声 018", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_019", label: "中文女声 019", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_021", label: "中文女声 021", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_022", label: "中文女声 022", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_023", label: "中文女声 023", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_024", label: "中文女声 024", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_026", label: "中文女声 026", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_027", label: "中文女声 027", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_028", label: "中文女声 028", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_032", label: "中文女声 032", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_036", label: "中文女声 036", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_038", label: "中文女声 038", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_039", label: "中文女声 039", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_040", label: "中文女声 040", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_042", label: "中文女声 042", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_043", label: "中文女声 043", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_044", label: "中文女声 044", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_046", label: "中文女声 046", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_047", label: "中文女声 047", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_048", label: "中文女声 048", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_049", label: "中文女声 049", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_051", label: "中文女声 051", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_059", label: "中文女声 059", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_060", label: "中文女声 060", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_067", label: "中文女声 067", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_070", label: "中文女声 070", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_071", label: "中文女声 071", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_072", label: "中文女声 072", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_073", label: "中文女声 073", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_074", label: "中文女声 074", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_075", label: "中文女声 075", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_076", label: "中文女声 076", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_077", label: "中文女声 077", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_078", label: "中文女声 078", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_079", label: "中文女声 079", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_083", label: "中文女声 083", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_084", label: "中文女声 084", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_085", label: "中文女声 085", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_086", label: "中文女声 086", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_087", label: "中文女声 087", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_088", label: "中文女声 088", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_090", label: "中文女声 090", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_092", label: "中文女声 092", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_093", label: "中文女声 093", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_094", label: "中文女声 094", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zf_099", label: "中文女声 099", language: "zh-CN", gender: "female", model: "kokoro/v1.1-zh" },
  { value: "zm_009", label: "中文男声 009", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_010", label: "中文男声 010", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_011", label: "中文男声 011", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_012", label: "中文男声 012", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_013", label: "中文男声 013", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_014", label: "中文男声 014", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_015", label: "中文男声 015", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_016", label: "中文男声 016", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_020", label: "中文男声 020", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_025", label: "中文男声 025", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_029", label: "中文男声 029", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_030", label: "中文男声 030", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_031", label: "中文男声 031", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_033", label: "中文男声 033", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_034", label: "中文男声 034", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_035", label: "中文男声 035", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_037", label: "中文男声 037", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_041", label: "中文男声 041", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_045", label: "中文男声 045", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_050", label: "中文男声 050", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_052", label: "中文男声 052", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_053", label: "中文男声 053", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_054", label: "中文男声 054", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_055", label: "中文男声 055", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_056", label: "中文男声 056", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_057", label: "中文男声 057", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_058", label: "中文男声 058", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_061", label: "中文男声 061", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_062", label: "中文男声 062", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_063", label: "中文男声 063", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_064", label: "中文男声 064", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_065", label: "中文男声 065", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_066", label: "中文男声 066", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_068", label: "中文男声 068", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_069", label: "中文男声 069", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_080", label: "中文男声 080", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_081", label: "中文男声 081", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_082", label: "中文男声 082", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_089", label: "中文男声 089", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_091", label: "中文男声 091", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_095", label: "中文男声 095", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_096", label: "中文男声 096", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_097", label: "中文男声 097", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_098", label: "中文男声 098", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "zm_100", label: "中文男声 100", language: "zh-CN", gender: "male", model: "kokoro/v1.1-zh" },
  { value: "af_heart", label: "English (US) · Heart", language: "en-US", gender: "female", model: "kokoro/v1.0" },
  { value: "af_alloy", label: "English (US) · Alloy", language: "en-US", gender: "female", model: "kokoro/v1.0" },
  { value: "af_aoede", label: "English (US) · Aoede", language: "en-US", gender: "female", model: "kokoro/v1.0" },
  { value: "af_bella", label: "English (US) · Bella", language: "en-US", gender: "female", model: "kokoro/v1.0" },
  { value: "af_jessica", label: "English (US) · Jessica", language: "en-US", gender: "female", model: "kokoro/v1.0" },
  { value: "af_kore", label: "English (US) · Kore", language: "en-US", gender: "female", model: "kokoro/v1.0" },
  { value: "af_nicole", label: "English (US) · Nicole", language: "en-US", gender: "female", model: "kokoro/v1.0" },
  { value: "af_nova", label: "English (US) · Nova", language: "en-US", gender: "female", model: "kokoro/v1.0" },
  { value: "af_river", label: "English (US) · River", language: "en-US", gender: "female", model: "kokoro/v1.0" },
  { value: "af_sarah", label: "English (US) · Sarah", language: "en-US", gender: "female", model: "kokoro/v1.0" },
  { value: "af_sky", label: "English (US) · Sky", language: "en-US", gender: "female", model: "kokoro/v1.0" },
  { value: "am_adam", label: "English (US) · Adam", language: "en-US", gender: "male", model: "kokoro/v1.0" },
  { value: "am_echo", label: "English (US) · Echo", language: "en-US", gender: "male", model: "kokoro/v1.0" },
  { value: "am_eric", label: "English (US) · Eric", language: "en-US", gender: "male", model: "kokoro/v1.0" },
  { value: "am_fenrir", label: "English (US) · Fenrir", language: "en-US", gender: "male", model: "kokoro/v1.0" },
  { value: "am_liam", label: "English (US) · Liam", language: "en-US", gender: "male", model: "kokoro/v1.0" },
  { value: "am_michael", label: "English (US) · Michael", language: "en-US", gender: "male", model: "kokoro/v1.0" },
  { value: "am_onyx", label: "English (US) · Onyx", language: "en-US", gender: "male", model: "kokoro/v1.0" },
  { value: "am_puck", label: "English (US) · Puck", language: "en-US", gender: "male", model: "kokoro/v1.0" },
  { value: "am_santa", label: "English (US) · Santa", language: "en-US", gender: "male", model: "kokoro/v1.0" },
];

export const kDefaultKokoroVoice = (text: string): string =>
  /[\u3400-\u9fff]/.test(text || "") ? "zf_001" : "af_heart";

export const KokoroVoiceLabel = (value?: string): string => {
  const found = KOKORO_VOICES.find((voice) => voice.value === value);
  return found ? found.label : value || "";
};

export const isKokoroVoice = (value?: string): boolean =>
  Boolean(value && KOKORO_VOICES.some((voice) => voice.value === value));

/**
 * Resolve a stored voice for the given language (and optionally model).
 * Language wins when the stored voice belongs to another model/language
 * (for example legacy voices af_maple/bf_vale from v1.1-zh).
 */
export const resolveKokoroVoice = (
  voice?: string,
  language?: string,
  model?: string
): string => {
  const lang = language === "en-US" || language === "en-GB" ? "en-US" : "zh-CN";
  const resolvedModel = modelForLanguage(lang);
  const voices = kokoroVoicesForModel(resolvedModel, lang);
  if (voice && voices.some((item) => item.value === voice)) return voice;
  return getDefaultKokoroVoice(resolvedModel, lang);
};
