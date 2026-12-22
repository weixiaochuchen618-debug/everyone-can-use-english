import { useContext, useEffect, useMemo, useState } from "react";
import { t } from "i18next";
import { useNavigate } from "react-router-dom";
import {
  AudioLinesIcon,
  LoaderIcon,
} from "lucide-react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Input,
  Label,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  toast,
} from "@renderer/components/ui";
import { AppSettingsProviderContext } from "@renderer/context";
import {
  KOKORO_LANGUAGES,
  KOKORO_MAX_TEXT_LENGTH,
  getDefaultKokoroVoice,
  kDefaultKokoroVoice,
  kokoroVoicesForModel,
  modelForLanguage,
} from "@/shared/kokoro";
import {
  QWEN3_LANGUAGES,
  QWEN3_MAX_TEXT_LENGTH,
  QWEN3_MODEL,
  getDefaultQwen3Voice,
  qwen3VoicesForLanguage,
} from "@/shared/qwen3";

const LANGUAGE_LABELS: Record<string, string> = {
  "zh-CN": "中文（普通话）",
  "en-US": "English (US)",
  "ja-JP": "日本語",
  "ko-KR": "한국어",
};

type TtsEngine = "kokoro" | "qwen3";

type Qwen3StatusInfo = {
  available: boolean;
  state?: string;
  error?: string | null;
  runtimeDir?: string;
};

type KokoroSegment = { text: string; startTime: number; endTime: number };
type TimelineWord = {
  type: "word";
  text: string;
  startTime: number;
  endTime: number;
};
type TimelineSentence = {
  type: "sentence";
  text: string;
  startTime: number;
  endTime: number;
  timeline: TimelineWord[];
};

const roundTime = (value: number) => Math.round(value * 10000) / 10000;

const splitTimelineWords = (text: string): string[] => {
  try {
    const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });
    const words = Array.from(segmenter.segment(text))
      .filter((item: any) => item.isWordLike)
      .map((item: any) => String(item.segment));
    if (words.length) return words;
  } catch {}
  return Array.from(text.replace(/\s+/g, " ").trim()).filter(Boolean);
};

/**
 * Build an echogarden-style sentence/word timeline from the per-segment
 * timestamps reported by the local TTS workers.
 */
const buildTimeline = (
  segments: KokoroSegment[],
  totalDuration: number
): TimelineSentence[] => {
  const timeline: TimelineSentence[] = [];
  let cursor = 0;
  for (const segment of segments) {
    const text = String(segment.text || "").trim();
    if (!text) continue;
    const start = Math.max(
      cursor,
      Math.min(Number(segment.startTime) || 0, totalDuration)
    );
    const end = Math.min(
      totalDuration,
      Math.max(start + 0.05, Number(segment.endTime) || start + 0.05)
    );
    if (end <= start) continue;
    const words = splitTimelineWords(text);
    const weights = words.map((word) => Array.from(word).length);
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0) || 1;
    const span = end - start;
    let acc = start;
    const wordEntries: TimelineWord[] = words.map((word, index) => {
      const wordStart = acc;
      const wordEnd =
        index === words.length - 1
          ? end
          : Math.min(end, acc + (span * weights[index]) / totalWeight);
      acc = wordEnd;
      return {
        type: "word",
        text: word,
        startTime: roundTime(wordStart),
        endTime: roundTime(wordEnd),
      };
    });
    timeline.push({
      type: "sentence",
      text,
      startTime: roundTime(start),
      endTime: roundTime(end),
      timeline: wordEntries,
    });
    cursor = end;
  }
  return timeline;
};

const buildAudioName = (text: string, fallback = "语音"): string => {
  const firstLine = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0) || "";
  const compact = firstLine.replace(/\s+/g, " ");
  const chars = Array.from(compact);
  const limit = 24;
  const name = chars.slice(0, limit).join("");
  return chars.length > limit ? `${name}…` : name || fallback;
};

export const AudioTtsDialog = () => {
  const { EnjoyApp } = useContext(AppSettingsProviderContext);
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [engine, setEngine] = useState<TtsEngine>(() => {
    try {
      return window.localStorage.getItem("enjoy.tts.localEngine") === "qwen3"
        ? "qwen3"
        : "kokoro";
    } catch {
      return "kokoro";
    }
  });
  const [text, setText] = useState("");
  const [language, setLanguage] = useState("zh-CN");
  const [voice, setVoice] = useState(() =>
    engine === "qwen3" ? getDefaultQwen3Voice("zh-CN") : "zf_001"
  );
  const [voiceTouched, setVoiceTouched] = useState(false);
  const [speed, setSpeed] = useState("1");
  const [generating, setGenerating] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [qwenStatus, setQwenStatus] = useState<Qwen3StatusInfo | null>(null);
  const [qwenStatusLoading, setQwenStatusLoading] = useState(false);
  const [progress, setProgress] = useState<{
    phase?: string;
    chunks: number;
    pieces: number;
  } | null>(null);

  const isQwen = engine === "qwen3";
  const model = isQwen ? QWEN3_MODEL : modelForLanguage(language);
  const languageOptions = isQwen ? QWEN3_LANGUAGES : KOKORO_LANGUAGES;
  const voicesForLanguage = useMemo(
    () =>
      isQwen
        ? qwen3VoicesForLanguage(language)
        : kokoroVoicesForModel(model, language),
    [isQwen, model, language]
  );
  const maxTextLength = isQwen ? QWEN3_MAX_TEXT_LENGTH : KOKORO_MAX_TEXT_LENGTH;

  const textLength = text.trim().length;
  const tooLong = text.length > maxTextLength;
  const qwenReady = Boolean(qwenStatus?.available) && !qwenStatusLoading;

  useEffect(() => {
    if (!open || !isQwen) return;
    let cancelled = false;
    setQwenStatusLoading(true);
    EnjoyApp.qwen3
      .getStatus()
      .then((status) => {
        if (!cancelled) setQwenStatus(status);
      })
      .catch((err: any) => {
        if (!cancelled) {
          setQwenStatus({
            available: false,
            error: err?.message || t("qwen3Tts.notInstalled"),
          });
        }
      })
      .finally(() => {
        if (!cancelled) setQwenStatusLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, isQwen]);

  useEffect(() => {
    if (!open) return;
    if (isQwen) {
      EnjoyApp.qwen3.onProgress((value) => {
        setProgress({
          phase: value?.phase,
          chunks: value?.chunk || 0,
          pieces: value?.total || 0,
        });
      });
      return () => {
        EnjoyApp.qwen3.removeProgressListeners();
      };
    }
    EnjoyApp.kokoro.onProgress((value) => {
      setProgress({
        chunks: value?.chunks || 0,
        pieces: value?.pieces || 0,
      });
    });
    return () => {
      EnjoyApp.kokoro.removeProgressListeners();
    };
  }, [open, isQwen]);

  const handleEngineChange = (value: TtsEngine) => {
    if (value === engine) return;
    setEngine(value);
    try {
      window.localStorage.setItem("enjoy.tts.localEngine", value);
    } catch {}
    setProgress(null);
    const supported = value === "qwen3" ? QWEN3_LANGUAGES : KOKORO_LANGUAGES;
    const nextLanguage = supported.includes(language) ? language : "zh-CN";
    setLanguage(nextLanguage);
    setVoiceTouched(false);
    setVoice(
      value === "qwen3"
        ? getDefaultQwen3Voice(nextLanguage)
        : getDefaultKokoroVoice(
            modelForLanguage(nextLanguage),
            nextLanguage
          )
    );
  };

  const resetAutoLanguage = (value: string) => {
    if (voiceTouched) return;
    let nextLanguage =
      value.trim().length === 0
        ? "zh-CN"
        : /[\u3400-\u9fff]/.test(value)
        ? "zh-CN"
        : "en-US";
    if (
      isQwen &&
      /[\u3040-\u30ff]/.test(value) &&
      !/[\u3400-\u9fff]/.test(value)
    ) {
      nextLanguage = "ja-JP";
    } else if (
      isQwen &&
      /[\uac00-\ud7af]/.test(value) &&
      !/[\u3400-\u9fff]/.test(value)
    ) {
      nextLanguage = "ko-KR";
    }
    const supported = isQwen ? QWEN3_LANGUAGES : KOKORO_LANGUAGES;
    const target = supported.includes(nextLanguage) ? nextLanguage : "zh-CN";
    if (target === language) return;
    setLanguage(target);
    setVoice(
      isQwen
        ? getDefaultQwen3Voice(target)
        : getDefaultKokoroVoice(modelForLanguage(target), target) ||
            kDefaultKokoroVoice(value)
    );
  };

  const handleLanguageChange = (nextLanguage: string) => {
    setLanguage(nextLanguage);
    setVoiceTouched(true);
    if (isQwen) {
      const candidates = qwen3VoicesForLanguage(nextLanguage);
      if (candidates.length && !candidates.some((v) => v.value === voice)) {
        setVoice(getDefaultQwen3Voice(nextLanguage));
      }
      return;
    }
    const nextModel = modelForLanguage(nextLanguage);
    const candidates = kokoroVoicesForModel(nextModel, nextLanguage);
    if (candidates.length && !candidates.some((v) => v.value === voice)) {
      setVoice(getDefaultKokoroVoice(nextModel, nextLanguage));
    }
  };

  const parsedSpeed = (() => {
    const n = Number(speed);
    if (!Number.isFinite(n)) return 1;
    return Math.max(0.5, Math.min(2.0, n));
  })();

  const handleGenerate = async () => {
    const content = text.trim();
    if (!content || tooLong || generating) return;
    if (isQwen && !qwenReady) {
      toast.error(qwenStatus?.error || t("qwen3Tts.notInstalled"));
      return;
    }
    setGenerating(true);
    setCancelling(false);
    setProgress(null);
    try {
      let result: any;
      if (isQwen) {
        result = await EnjoyApp.qwen3.synthesizeToFile({
          text: content,
          voice,
          language,
          model: QWEN3_MODEL,
        });
      } else {
        result = await EnjoyApp.kokoro.synthesizeToFile({
          text: content,
          voice,
          speed: parsedSpeed,
          model,
        });
      }
      const audio = await EnjoyApp.audios.create(result.filePath, {
        name: buildAudioName(content, isQwen ? "千问3 语音" : "Kokoro 语音"),
        originalText: content,
        compressing: true,
      });
      try {
        const metadata: any = audio.metadata || {};
        const sourceDuration = Math.max(0.1, (result.durationMs || 0) / 1000);
        const finalDuration = Number(
          metadata.duration || metadata.format?.duration || sourceDuration
        );
        const scale = finalDuration / sourceDuration;
        const scaledSegments = (result.segments || []).map((segment: any) => ({
          text: segment.text,
          startTime: segment.startTime * scale,
          endTime: segment.endTime * scale,
        }));
        const timeline = buildTimeline(scaledSegments, finalDuration);
        if (timeline.length) {
          const transcription =
            await EnjoyApp.transcriptions.findOrCreate({
              targetType: "Audio",
              targetId: audio.id,
            });
          await EnjoyApp.transcriptions.update(transcription.id, {
            result: {
              transcript: content,
              originalText: content,
              timeline,
            },
            engine: isQwen ? "qwen3" : "kokoro",
            model: result.model || model,
            language,
            state: "finished",
          });
        }
      } catch (err) {
        console.warn("Failed to save TTS transcription timeline", err);
      }
      toast.success(t("kokoroTts.saved"));
      setOpen(false);
      setText("");
      setVoiceTouched(false);
      setProgress(null);
      navigate(`/audios/${audio.id}`);
    } catch (err: any) {
      if (err?.code === "QWEN3_CANCELLED") {
        toast.success(t("qwen3Tts.cancelled"));
      } else {
        toast.error(
          err?.message || t(isQwen ? "qwen3Tts.failed" : "kokoroTts.failed")
        );
      }
    } finally {
      setGenerating(false);
      setCancelling(false);
    }
  };

  const handleCancelQwen = async () => {
    if (cancelling) return;
    setCancelling(true);
    try {
      await EnjoyApp.qwen3.cancel();
    } catch {
      setCancelling(false);
    }
  };

  const handleOpenChange = (value: boolean) => {
    if (generating) return;
    setOpen(value);
    if (!value) setProgress(null);
  };

  const progressText = (() => {
    if (isQwen) {
      if (!progress || progress.phase === "loading") {
        return t("qwen3Tts.generatingLoading");
      }
      if (progress.chunks > 0 && progress.pieces > 1) {
        return t("qwen3Tts.generatingChunks", {
          chunks: progress.chunks,
          pieces: progress.pieces,
        });
      }
      return t("qwen3Tts.generating");
    }
    if (progress && progress.chunks > 0 && progress.pieces > 1) {
      return t("kokoroTts.generatingChunks", {
        chunks: progress.chunks,
        pieces: progress.pieces,
      });
    }
    return t("kokoroTts.generating");
  })();

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button data-testid="audios-kokoro-tts-button">
          <AudioLinesIcon className="w-4 h-4 mr-1" />
          {t("kokoroTts.button")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {t(isQwen ? "qwen3Tts.title" : "kokoroTts.title")}
          </DialogTitle>
          <DialogDescription>
            {t(isQwen ? "qwen3Tts.description" : "kokoroTts.description")}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label>{t("kokoroTts.engineLabel")}</Label>
            <Select
              value={engine}
              disabled={generating}
              onValueChange={(value) => handleEngineChange(value as TtsEngine)}
            >
              <SelectTrigger data-testid="tts-engine-select">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="kokoro">
                    {t("kokoroTts.engineKokoro")}
                  </SelectItem>
                  <SelectItem value="qwen3">
                    {t("kokoroTts.engineQwen3")}
                  </SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          {isQwen && (
            <div
              data-testid="qwen3-tts-status"
              className={`rounded-md border px-3 py-2 text-xs leading-relaxed ${
                qwenReady
                  ? "text-muted-foreground bg-muted/40"
                  : "border-destructive/50 text-destructive"
              }`}
            >
              {qwenStatusLoading || !qwenStatus
                ? t("qwen3Tts.checking")
                : qwenReady
                ? t("qwen3Tts.ready")
                : `${t("qwen3Tts.notInstalled")}${
                    qwenStatus.error ? ` ${qwenStatus.error}` : ""
                  }`}
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="kokoro-tts-text">{t("kokoroTts.textLabel")}</Label>
              <span
                className={`text-xs ${
                  tooLong ? "text-destructive" : "text-muted-foreground"
                }`}
              >
                {text.length}/{maxTextLength}
              </span>
            </div>
            <Textarea
              id="kokoro-tts-text"
              data-testid="kokoro-tts-text"
              rows={7}
              value={text}
              disabled={generating}
              placeholder={t("kokoroTts.textPlaceholder")}
              onChange={(event) => {
                const value = event.target.value;
                setText(value);
                resetAutoLanguage(value);
              }}
              className="resize-y min-h-32"
            />
            {tooLong && (
              <p className="text-xs text-destructive">
                {t("kokoroTts.limitExceeded", {
                  limit: maxTextLength,
                })}
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label>{t("kokoroTts.language")}</Label>
              <Select
                value={language}
                disabled={generating}
                onValueChange={handleLanguageChange}
              >
                <SelectTrigger data-testid="kokoro-tts-language">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {languageOptions.map((code) => (
                      <SelectItem key={code} value={code}>
                        {LANGUAGE_LABELS[code] || code}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>{t("kokoroTts.voice")}</Label>
              <Select
                value={voice}
                disabled={generating}
                onValueChange={(value) => {
                  setVoice(value);
                  setVoiceTouched(true);
                }}
              >
                <SelectTrigger data-testid="kokoro-tts-voice">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  <SelectGroup>
                    {voicesForLanguage.map((item: any) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
          </div>

          {isQwen ? (
            <p className="text-xs text-muted-foreground">
              {t("qwen3Tts.speedNotSupported")}
            </p>
          ) : (
            <div className="flex items-end gap-3">
              <div className="space-y-2 w-36">
                <Label htmlFor="kokoro-tts-speed">
                  {t("kokoroTts.speed")}
                </Label>
                <Input
                  id="kokoro-tts-speed"
                  data-testid="kokoro-tts-speed"
                  type="number"
                  min={0.5}
                  max={2}
                  step={0.05}
                  value={speed}
                  disabled={generating}
                  onChange={(event) => setSpeed(event.target.value)}
                  onBlur={() => setSpeed(String(parsedSpeed))}
                />
              </div>
              <p className="text-xs text-muted-foreground pb-2">
                {t("kokoroTts.speedHint")}
              </p>
            </div>
          )}

          <p className="text-xs text-muted-foreground">
            {t(isQwen ? "qwen3Tts.modelInfo" : "kokoroTts.modelInfo")}
          </p>

          {generating && (
            <div
              className="flex items-center gap-2 text-sm text-muted-foreground"
              data-testid="kokoro-tts-progress"
            >
              <LoaderIcon className="w-4 h-4 animate-spin" />
              <span>{progressText}</span>
            </div>
          )}
        </div>

        <DialogFooter>
          {generating && isQwen ? (
            <Button
              variant="ghost"
              data-testid="qwen3-tts-cancel"
              disabled={cancelling}
              onClick={handleCancelQwen}
            >
              {t("qwen3Tts.cancel")}
            </Button>
          ) : (
            <Button
              variant="ghost"
              disabled={generating}
              onClick={() => setOpen(false)}
            >
              {t("cancel")}
            </Button>
          )}
          <Button
            data-testid="kokoro-tts-generate"
            disabled={
              !textLength || tooLong || generating || (isQwen && !qwenReady)
            }
            onClick={handleGenerate}
          >
            {generating && <LoaderIcon className="w-4 h-4 mr-1 animate-spin" />}
            {t("kokoroTts.generate")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
