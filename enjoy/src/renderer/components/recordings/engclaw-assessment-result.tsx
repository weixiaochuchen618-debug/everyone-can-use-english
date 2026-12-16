import { memo, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Button,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Progress,
  RadialProgress,
  ScrollArea,
  Separator,
  Switch,
} from "@renderer/components/ui";
import { InfoIcon, Volume2Icon } from "lucide-react";
import type { EngclawAssessmentType } from "@renderer/hooks";
import {
  buildEngclawViewModel,
  type EngclawErrorType,
  type EngclawViewWord,
} from "@renderer/lib/engclaw-view-model";

const scoreColor = (score: number, type: "text" | "bg" = "text") => {
  if (!score) return type === "text" ? "text-gray-500" : "bg-gray-400";
  if (score >= 80) return type === "text" ? "text-green-600" : "bg-green-600";
  if (score >= 60) return type === "text" ? "text-yellow-600" : "bg-yellow-600";
  return type === "text" ? "text-red-600" : "bg-red-600";
};

const ERROR_ROWS: Array<{
  type: EngclawErrorType;
  badgeClass: string;
  labelKey: string;
  tooltipKey: string;
}> = [
  {
    type: "mispronunciation",
    badgeClass: "bg-yellow-600",
    labelKey: "models.pronunciationAssessment.errors.misspronunciation",
    tooltipKey: "models.pronunciationAssessment.explainations.misspronunciation",
  },
  {
    type: "omission",
    badgeClass: "bg-gray-600 text-white",
    labelKey: "models.pronunciationAssessment.errors.omission",
    tooltipKey: "models.pronunciationAssessment.explainations.omission",
  },
  {
    type: "insertion",
    badgeClass: "bg-red-600 text-white",
    labelKey: "models.pronunciationAssessment.errors.insertion",
    tooltipKey: "models.pronunciationAssessment.explainations.insertion",
  },
];

const ScoreBar = ({
  label,
  explaination,
  score,
}: {
  label: string;
  explaination?: string;
  score: number;
}) => (
  <div className="w-full">
    <div className="flex items-center justify-between mb-2">
      <span>
        {label}
        <InfoIcon
          data-tooltip-id="recording-tooltip"
          data-tooltip-content={explaination}
          className="inline w-3 h-3 cursor-pointer ml-2"
        />
      </span>
      <span>{Math.round(score)}</span>
    </div>
    <Progress
      className="h-3"
      indicatorClassName={scoreColor(score, "bg")}
      value={score || 0}
    />
  </div>
);

const LocalScoreSummary = ({
  total,
  accuracy,
  fluency,
  completeness,
}: {
  total: number;
  accuracy: number;
  fluency: number;
  completeness: number;
}) => {
  const { t } = useTranslation();
  return (
    <div className="flex-1 p-4 flex items-center justify-center relative">
      <div className="grid grid-cols-3 gap-8">
        <div>
          <div
            className="mb-4 text-center"
            data-tooltip-id="recording-tooltip"
            data-tooltip-content={t(
              "models.pronunciationAssessment.explainations.pronunciationScore"
            )}
          >
            {t("pronunciationAssessment")}
          </div>
          <RadialProgress
            className="w-40 h-40 mx-auto mb-4"
            ringClassName={scoreColor(total)}
            progress={total}
            fontSize={24}
          />
          <div className="flex items-center space-x-4">
            <div className="flex items-center space-x-1">
              <span className="w-3 h-3 bg-red-600"></span>
              <span className="text-sm">0~59</span>
            </div>
            <div className="flex items-center space-x-1">
              <span className="w-3 h-3 bg-yellow-600"></span>
              <span className="text-sm">60~79</span>
            </div>
            <div className="flex items-center space-x-1">
              <span className="w-3 h-3 bg-green-600"></span>
              <span className="text-sm">80~100</span>
            </div>
          </div>
        </div>
        <div className="col-span-2 flex flex-col justify-between w-full">
          <ScoreBar
            score={accuracy}
            label={t("models.pronunciationAssessment.accuracyScore")}
            explaination={t(
              "models.pronunciationAssessment.explainations.accuracyScore"
            )}
          />
          <ScoreBar
            score={fluency}
            label={t("models.pronunciationAssessment.fluencyScore")}
            explaination={t(
              "models.pronunciationAssessment.explainations.fluencyScore"
            )}
          />
          <ScoreBar
            score={completeness}
            label={t("models.pronunciationAssessment.completenessScore")}
            explaination={t(
              "models.pronunciationAssessment.explainations.completenessScore"
            )}
          />
        </div>
      </div>
    </div>
  );
};

const WordSpan = ({
  item,
  type,
}: {
  item: EngclawViewWord;
  type: EngclawErrorType | null;
}) => {
  const base =
    "mx-1 px-2 py-1 text-xl font-serif tracking-wide cursor-pointer";
  if (type === "mispronunciation") {
    return <span className={`${base} bg-yellow-600`}>{item.word}</span>;
  }
  if (type === "omission") {
    return <span className={`${base} bg-gray-600 text-white`}>[{item.word}]</span>;
  }
  if (type === "insertion") {
    return (
      <span className={`${base} bg-red-600 text-white line-through`}>
        {item.word}
      </span>
    );
  }
  return <span className={base}>{item.word}</span>;
};

const LocalWordResult = memo(
  ({
    item,
    errorDisplay,
    src,
    currentTime,
    onPlayOrigin,
  }: {
    item: EngclawViewWord;
    errorDisplay: Record<EngclawErrorType, boolean>;
    src?: string;
    currentTime?: number;
    onPlayOrigin?: (word: string, index: number) => void;
  }) => {
    const { t } = useTranslation();
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const timeHandlerRef = useRef<(() => void) | null>(null);
    const active =
      item.startSample != null &&
      item.endSample != null &&
      typeof currentTime === "number" &&
      currentTime * 16000 >= item.startSample &&
      currentTime * 16000 < item.endSample;
    const displayType =
      item.errorType && errorDisplay[item.errorType] ? item.errorType : null;
    const hasPhones = item.phones.length > 0;

    useEffect(() => {
      return () => {
        const audio = audioRef.current;
        if (audio) {
          audio.pause();
          if (timeHandlerRef.current) {
            audio.removeEventListener("timeupdate", timeHandlerRef.current);
          }
        }
        audioRef.current = null;
      };
    }, []);

    const playMine = () => {
      if (!src || item.startSample == null || item.endSample == null) return;
      if (!audioRef.current) audioRef.current = new Audio(src);
      const audio = audioRef.current;
      const start = item.startSample / 16000;
      const end = item.endSample / 16000;
      if (timeHandlerRef.current) {
        audio.removeEventListener("timeupdate", timeHandlerRef.current);
      }
      const handler = () => {
        if (audio.currentTime >= end) {
          audio.pause();
          audio.removeEventListener("timeupdate", handler);
        }
      };
      timeHandlerRef.current = handler;
      try {
        audio.currentTime = start;
        audio.addEventListener("timeupdate", handler);
        void audio.play().catch(() => {});
      } catch {}
    };

    return (
      <Popover>
        <PopoverTrigger asChild>
          <div className="text-center mb-3 cursor-pointer">
            <div
              className={
                active ? "underline underline-offset-4" : ""
              }
            >
              <WordSpan item={item} type={displayType} />
            </div>
            <div className="mb-1">
              {item.phones.map((phone, index) => (
                <span
                  key={index}
                  className={`italic font-code ${
                    !phone.ok
                      ? "font-bold text-red-600"
                      : "text-foreground/70"
                  }`}
                >
                  {phone.symbol}
                </span>
              ))}
            </div>
          </div>
        </PopoverTrigger>
        <PopoverContent align="start" className="bg-muted w-auto max-w-[18rem]">
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <span className="font-serif text-base font-medium">
                {item.word}
              </span>
              {displayType && (() => {
                const row = ERROR_ROWS.find((r) => r.type === displayType);
                return (
                  <span className={`text-xs px-1 ${row?.badgeClass || ""}`}>
                    {row ? t(row.labelKey) : displayType}
                  </span>
                );
              })()}
            </div>
            {hasPhones && (
              <div className="flex flex-wrap items-start gap-2">
                {item.phones.map((phone, index) => (
                  <div
                    key={index}
                    className={`text-center ${
                      !phone.ok ? "text-red-600" : ""
                    }`}
                  >
                    <div className={`font-code ${!phone.ok ? "font-bold" : ""}`}>
                      {phone.symbol}
                    </div>
                    {!phone.ok && (
                      <div className="text-[11px] font-code">
                        {phone.heard ? `→ ${phone.heard}` : t("models.pronunciationAssessment.errors.omission")}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
            {(src || onPlayOrigin) && (
              <div className="space-y-1 pt-1">
                {src && item.startSample != null && item.endSample != null && (
                  <div className="flex items-center gap-2 text-sm">
                    <span>{t("myPronunciation")}</span>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t("myPronunciation")}
                      onClick={playMine}
                    >
                      <Volume2Icon className="w-4 h-4" />
                    </Button>
                  </div>
                )}
                {onPlayOrigin && item.errorType !== "insertion" && (
                  <div className="flex items-center gap-2 text-sm">
                    <span>{t("originalPronunciation")}</span>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t("originalPronunciation")}
                      onClick={() => onPlayOrigin(item.word, item.occurrence)}
                    >
                      <Volume2Icon className="w-4 h-4" />
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>
        </PopoverContent>
      </Popover>
    );
  }
);

export const EngclawAssessmentResult = ({
  assessment,
  onReanalyze,
  src,
  currentTime,
  onPlayOrigin,
}: {
  assessment: EngclawAssessmentType;
  onReanalyze?: () => void;
  src?: string;
  currentTime?: number;
  onPlayOrigin?: (word: string, index: number) => void;
}) => {
  const { t, i18n } = useTranslation();
  const zh = (i18n.language || "en").toLowerCase().startsWith("zh");
  const L = (zhText: string, enText: string) => (zh ? zhText : enText);
  const [errorDisplay, setErrorDisplay] = useState<
    Record<EngclawErrorType, boolean>
  >({
    mispronunciation: true,
    omission: true,
    insertion: true,
  });
  const vm = buildEngclawViewModel(assessment);

  return (
    <div data-testid="engclaw-local-result">
      <ScrollArea className="min-h-72">
        <div className="flex items-start justify-between space-x-6">
          <div className="flex-1 py-4 flex items-center flex-wrap">
            {vm.words.map((item) => (
              <LocalWordResult
                key={item.key}
                item={item}
                errorDisplay={errorDisplay}
                src={src}
                currentTime={currentTime}
                onPlayOrigin={onPlayOrigin}
              />
            ))}
          </div>

          <div className="">
            <div className="font-bold mb-4">{t("errors")}</div>
            {ERROR_ROWS.map((row) => (
              <div
                key={row.type}
                className="flex items-center justify-between space-x-6 mb-2 min-w-[12rem]"
              >
                <div className="flex items-center">
                  <span
                    className={`${row.badgeClass} text-sm px-1`}
                  >
                    {vm.counts[row.type]}
                  </span>
                  <span className="ml-2">{t(row.labelKey)}</span>
                  <InfoIcon
                    data-tooltip-id="recording-tooltip"
                    data-tooltip-content={t(row.tooltipKey)}
                    className="inline w-3 h-3 cursor-pointer ml-2"
                  />
                </div>
                <Switch
                  checked={errorDisplay[row.type]}
                  aria-label={t(row.labelKey)}
                  onClick={() =>
                    setErrorDisplay({
                      ...errorDisplay,
                      [row.type]: !errorDisplay[row.type],
                    })
                  }
                />
              </div>
            ))}
            {onReanalyze && (
              <Button
                size="sm"
                variant="outline"
                className="mt-3 w-full"
                onClick={onReanalyze}
              >
                {L("重新分析", "Analyze again")}
              </Button>
            )}
          </div>
        </div>
      </ScrollArea>

      <Separator />

      <LocalScoreSummary
        total={vm.total}
        accuracy={vm.accuracy}
        fluency={vm.fluency}
        completeness={vm.completeness}
      />

      <Separator />

      <div className="px-4 py-4 space-y-2" data-testid="engclaw-analysis">
        <div className="text-sm font-semibold">
          {L("问题分析", "Analysis")}
        </div>
        {vm.issues.length === 0 ? (
          <div className="text-sm text-muted-foreground">
            {L("未发现明显发音问题。", "No obvious pronunciation issues.")}
          </div>
        ) : (
          <ul className="space-y-1 text-sm">
            {vm.issues.map((issue, index) => (
              <li key={index} className="flex items-start gap-2">
                <span
                  className={`mt-1.5 inline-block w-1.5 h-1.5 rounded-full shrink-0 ${
                    ERROR_ROWS.find((r) => r.type === issue.type)?.badgeClass ||
                    ""
                  }`}
                />
                <span>
                  <span className="font-medium">{issue.word}</span>
                  <span className="text-muted-foreground">：</span>
                  {issue.text}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};
