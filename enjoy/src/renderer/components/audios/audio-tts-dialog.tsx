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

const LANGUAGE_LABELS: Record<string, string> = {
  "zh-CN": "中文（普通话）",
  "en-US": "English (US)",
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
 * timestamps reported by the local TTS worker.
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

const buildAudioName = (text: string): string => {
  const firstLine = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0) || "";
  const compact = firstLine.replace(/\s+/g, " ");
  const chars = Array.from(compact);
  const limit = 24;
  const name = chars.slice(0, limit).join("");
  return chars.length > limit ? `${name}…` : name || "Kokoro 语音";
};

export const AudioTtsDialog = () => {
  const { EnjoyApp } = useContext(AppSettingsProviderContext);
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [language, setLanguage] = useState("zh-CN");
  const [voice, setVoice] = useState("zf_001");
  const [voiceTouched, setVoiceTouched] = useState(false);
  const [speed, setSpeed] = useState("1");
  const [generating, setGenerating] = useState(false);
  const [progress, setProgress] = useState<{
    chunks: number;
    pieces: number;
  } | null>(null);

  const model = modelForLanguage(language);
  const voicesForLanguage = useMemo(
    () => kokoroVoicesForModel(model, language),
    [model, language]
  );

  const textLength = text.trim().length;
  const tooLong = text.length > KOKORO_MAX_TEXT_LENGTH;

  useEffect(() => {
    if (!open) return;
    EnjoyApp.kokoro.onProgress((value) => {
      setProgress({
        chunks: value?.chunks || 0,
        pieces: value?.pieces || 0,
      });
    });
    return () => {
      EnjoyApp.kokoro.removeProgressListeners();
    };
  }, [open]);

  const resetAutoLanguage = (value: string) => {
    if (voiceTouched) return;
    const nextLanguage =
      value.trim().length === 0
        ? "zh-CN"
        : /[\u3400-\u9fff]/.test(value)
        ? "zh-CN"
        : "en-US";
    if (nextLanguage === language) return;
    setLanguage(nextLanguage);
    setVoice(
      getDefaultKokoroVoice(
        modelForLanguage(nextLanguage),
        nextLanguage
      ) || kDefaultKokoroVoice(value)
    );
  };

  const handleLanguageChange = (nextLanguage: string) => {
    setLanguage(nextLanguage);
    setVoiceTouched(true);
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
    setGenerating(true);
    setProgress(null);
    try {
      const result = await EnjoyApp.kokoro.synthesizeToFile({
        text: content,
        voice,
        speed: parsedSpeed,
        model,
      });
      const audio = await EnjoyApp.audios.create(result.filePath, {
        name: buildAudioName(content),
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
        const scaledSegments = (result.segments || []).map((segment) => ({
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
            engine: "kokoro",
            model: result.model || model,
            language,
            state: "finished",
          });
        }
      } catch (err) {
        console.warn("Failed to save Kokoro transcription timeline", err);
      }
      toast.success(t("kokoroTts.saved"));
      setOpen(false);
      setText("");
      setVoiceTouched(false);
      setProgress(null);
      navigate(`/audios/${audio.id}`);
    } catch (err: any) {
      toast.error(err?.message || t("kokoroTts.failed"));
    } finally {
      setGenerating(false);
    }
  };

  const handleOpenChange = (value: boolean) => {
    if (generating) return;
    setOpen(value);
  };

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
          <DialogTitle>{t("kokoroTts.title")}</DialogTitle>
          <DialogDescription>{t("kokoroTts.description")}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="kokoro-tts-text">{t("kokoroTts.textLabel")}</Label>
              <span
                className={`text-xs ${
                  tooLong ? "text-destructive" : "text-muted-foreground"
                }`}
              >
                {text.length}/{KOKORO_MAX_TEXT_LENGTH}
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
                  limit: KOKORO_MAX_TEXT_LENGTH,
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
                    {KOKORO_LANGUAGES.map((code) => (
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
                    {voicesForLanguage.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex items-end gap-3">
            <div className="space-y-2 w-36">
              <Label htmlFor="kokoro-tts-speed">{t("kokoroTts.speed")}</Label>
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

          <p className="text-xs text-muted-foreground">
            {t("kokoroTts.modelInfo")}
          </p>

          {generating && (
            <div
              className="flex items-center gap-2 text-sm text-muted-foreground"
              data-testid="kokoro-tts-progress"
            >
              <LoaderIcon className="w-4 h-4 animate-spin" />
              <span>
                {progress && progress.chunks > 0 && progress.pieces > 1
                  ? t("kokoroTts.generatingChunks", {
                      chunks: progress.chunks,
                      pieces: progress.pieces,
                    })
                  : t("kokoroTts.generating")}
              </span>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button
            variant="ghost"
            disabled={generating}
            onClick={() => setOpen(false)}
          >
            {t("cancel")}
          </Button>
          <Button
            data-testid="kokoro-tts-generate"
            disabled={!textLength || tooLong || generating}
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
