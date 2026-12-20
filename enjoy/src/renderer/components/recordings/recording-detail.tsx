import {
  PronunciationAssessmentFulltextResult,
  PronunciationAssessmentScoreResult,
  WavesurferPlayer,
} from "@renderer/components";
import {
  Button,
  Progress,
  ScrollArea,
  Separator,
  toast,
} from "@renderer/components/ui";
import { useRef, useState, useContext, useEffect } from "react";
import { AppSettingsProviderContext } from "@renderer/context";
import { Tooltip } from "react-tooltip";
import {
  usePronunciationAssessments,
  useEngclawStatus,
  newEngclawRequestId,
  engclawErrorMessage,
  engclawStageLabel,
  type EngclawAssessmentType,
} from "@renderer/hooks";
import { useTranslation } from "react-i18next";
import { LoaderIcon, XIcon, RefreshCwIcon, PlayIcon } from "lucide-react";
import { EngclawAssessmentResult } from "./engclaw-assessment-result";

// Keep in sync with MAX_LOCAL_DURATION_MS in main/engclaw/manager.ts.
// Full-text read-through recordings are usually longer than one sentence.
const MAX_LOCAL_DURATION_MS = 5 * 60_000;

export const RecordingDetail = (props: {
  recording: RecordingType;
  pronunciationAssessment?: PronunciationAssessmentType;
  onAssess?: (assessment: PronunciationAssessmentType) => void;
  onPlayOrigin?: (word: string, index: number) => void;
}) => {
  const { recording, onAssess, onPlayOrigin } = props;
  if (!recording) return;

  const { i18n } = useTranslation();
  const zh = (i18n.language || "en").toLowerCase().startsWith("zh");
  const L = (zhText: string, enText: string) => (zh ? zhText : enText);

  const { EnjoyApp, learningLanguage } = useContext(AppSettingsProviderContext);
  const engclawStatus = useEngclawStatus();
  const statusLoaded = engclawStatus !== null;
  // Existing historical Azure assessment views pass pronunciationAssessment
  // explicitly; keep them on the Azure view. Otherwise the selected engine
  // decides which panel is shown.
  const localMode =
    Boolean(engclawStatus?.enabled) && !props.pronunciationAssessment;

  const [pronunciationAssessment, setPronunciationAssessment] =
    useState<PronunciationAssessmentType>(
      props.pronunciationAssessment || recording.pronunciationAssessment
    );
  const { result } = pronunciationAssessment || {};
  const [currentTime, setCurrentTime] = useState<number>(0);

  const { createAssessment } = usePronunciationAssessments();
  const [assessing, setAssessing] = useState(false);

  const [localAssessment, setLocalAssessment] =
    useState<EngclawAssessmentType | null>(null);
  const [localLoading, setLocalLoading] = useState(false);
  const [localAnalyzing, setLocalAnalyzing] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const activeRequestRef = useRef<string | null>(null);
  const activeRecordingRef = useRef<string | null>(null);
  const startLocalAnalyzeRef = useRef<() => void>(() => {});

  const assess = () => {
    if (assessing) return;
    if (result) return;

    if (recording.duration > 60 * 1000) {
      toast.error(L("录音过长，无法评估", "Recording is too long to assess"));
      return;
    }
    setAssessing(true);
    createAssessment({
      recording,
      reference: recording.referenceText?.replace(/[—]/g, ", ") || "",
      language: recording.language || learningLanguage,
    })
      .then((assessment) => {
        onAssess && onAssess(assessment);
        setPronunciationAssessment(assessment);
      })
      .catch((err) => {
        toast.error(err.message);
      })
      .finally(() => {
        setAssessing(false);
      });
  };

  // Azure path: unchanged behavior, but wait until the engine setting is known
  // so a user who selected Engclaw never triggers an Azure token request.
  useEffect(() => {
    if (localMode) return;
    if (!statusLoaded) return;
    assess();
  }, [recording, localMode, statusLoaded]);

  // Local path: load the saved local result when a recording is opened.
  // If there is no saved result (or the reference text changed), start the
  // local analysis automatically so pressing the hotkey gives a score directly.
  useEffect(() => {
    if (!localMode) return;
    if (!EnjoyApp?.engclaw) return;
    let alive = true;
    let shouldAuto = false;
    activeRecordingRef.current = recording.id;
    setLocalAssessment(null);
    setLocalError(null);
    setLocalLoading(true);
    EnjoyApp.engclaw
      .getAssessment(recording.id)
      .then((row: EngclawAssessmentType | null) => {
        if (!alive) return;
        setLocalAssessment(row || null);
        shouldAuto = !row || Boolean(row.stale);
      })
      .catch((err: any) => {
        if (!alive) return;
        setLocalError(engclawErrorMessage(err, zh));
      })
      .finally(() => {
        if (!alive) return;
        setLocalLoading(false);
        if (shouldAuto) {
          setTimeout(() => {
            if (alive) startLocalAnalyzeRef.current();
          }, 0);
        }
      });
    return () => {
      alive = false;
    };
  }, [recording.id, recording.referenceText, localMode]);

  // Cancel in-flight local analysis when leaving this recording/unmounting.
  useEffect(() => {
    return () => {
      const requestId = activeRequestRef.current;
      if (requestId) {
        activeRequestRef.current = null;
        try {
          void EnjoyApp?.engclaw?.cancel(requestId);
        } catch {}
      }
    };
  }, [recording.id]);

  const startLocalAnalyze = async () => {
    if (localAnalyzing) return;
    const duration = recording.duration || 0;
    if (duration > MAX_LOCAL_DURATION_MS) {
      toast.error(
        L(
          "本地分析仅支持 5 分钟以内录音，请改用 Azure 评估",
          "Local analysis supports recordings up to 5 minutes; use Azure instead"
        )
      );
      return;
    }

    const requestId = newEngclawRequestId();
    if (!requestId) return;
    activeRequestRef.current = requestId;
    setLocalAnalyzing(true);
    setLocalError(null);
    try {
      const saved: EngclawAssessmentType = await EnjoyApp.engclaw.analyze(
        recording.id,
        requestId
      );
      if (activeRequestRef.current !== requestId) return;
      if (activeRecordingRef.current !== recording.id) return;
      setLocalAssessment(saved);
    } catch (err: any) {
      if (activeRequestRef.current !== requestId) return;
      const msg = engclawErrorMessage(err, zh);
      const cancelled =
        err?.code === "CANCELLED" ||
        msg.includes("已取消") ||
        msg.includes("cancelled");
      if (!cancelled) {
        setLocalError(msg);
      } else {
        setLocalError(null);
      }
    } finally {
      if (activeRequestRef.current === requestId) {
        activeRequestRef.current = null;
        setLocalAnalyzing(false);
      }
    }
  };

  startLocalAnalyzeRef.current = startLocalAnalyze;

  const useAzureInstead = async () => {
    try {
      await EnjoyApp.engclaw.setEnabled(false);
    } catch (err: any) {
      toast.error(engclawErrorMessage(err, zh));
    }
  };

  const cancelLocalAnalyze = async () => {
    const requestId = activeRequestRef.current;
    if (!requestId) {
      setLocalAnalyzing(false);
      return;
    }
    activeRequestRef.current = null;
    setLocalAnalyzing(false);
    setLocalError(null);
    try {
      await EnjoyApp.engclaw.cancel(requestId);
    } catch {}
  };

  const renderLocalBody = () => {
    if (localLoading) {
      return (
        <div className="py-8 flex items-center justify-center gap-2 text-sm text-muted-foreground">
          <LoaderIcon className="size-4 animate-spin" />
          {L("读取本地评估结果…", "Loading local result…")}
        </div>
      );
    }

    if (localAnalyzing) {
      return (
        <div className="py-6 space-y-3" data-testid="engclaw-local-analyzing">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-medium">
              <LoaderIcon className="size-4 animate-spin" />
              {engclawStageLabel(engclawStatus?.stage || "queued", zh)}
            </div>
            <Button size="sm" variant="outline" onClick={cancelLocalAnalyze}>
              <XIcon className="size-3.5 mr-1" />
              {L("取消", "Cancel")}
            </Button>
          </div>
          <Progress value={35} />
        </div>
      );
    }

    return (
      <div className="space-y-4">
        {localError && (
          <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive space-y-2">
            <div>{localError}</div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={startLocalAnalyze}>
                <RefreshCwIcon className="size-3.5 mr-1" />
                {L("重试本地分析", "Retry local analysis")}
              </Button>
              <Button size="sm" variant="ghost" onClick={useAzureInstead}>
                {L("改用 Azure 评估", "Use Azure instead")}
              </Button>
            </div>
          </div>
        )}

        {localAssessment ? (
          <EngclawAssessmentResult
            assessment={localAssessment}
            onReanalyze={startLocalAnalyze}
            src={recording.src}
            currentTime={currentTime}
            onPlayOrigin={onPlayOrigin}
          />
        ) : (
          <div className="space-y-4">
            <ScrollArea className="min-h-40 py-2 px-4 select-text">
              {(recording?.referenceText || "")
                .split("\n")
                .map((line, index) => (
                  <div
                    key={index}
                    className="text-lg font-serif tracking-wide mb-2"
                  >
                    {line}
                  </div>
                ))}
            </ScrollArea>
            {!localError && (
              <div className="flex justify-center">
                <Button size="sm" variant="outline" onClick={startLocalAnalyze}>
                  <PlayIcon className="size-3.5 mr-1" />
                  {L("开始本地分析", "Start local analysis")}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="">
      <div className="flex justify-center mb-6">
        <WavesurferPlayer
          id={recording.id}
          src={recording.src}
          setCurrentTime={setCurrentTime}
        />
      </div>

      <Separator />

      {localMode ? (
        <div>{renderLocalBody()}</div>
      ) : result ? (
        <PronunciationAssessmentFulltextResult
          className="py-4"
          words={result.words}
          currentTime={currentTime}
          src={recording.src}
          onPlayOrigin={onPlayOrigin}
        />
      ) : (
        <ScrollArea className="min-h-72 py-4 px-8 select-text">
          {(recording?.referenceText || "").split("\n").map((line, index) => (
            <div key={index} className="text-xl font-serif tracking-wide mb-2">
              {line}
            </div>
          ))}
        </ScrollArea>
      )}

      {!localMode && (
        <>
          <Separator />
          <PronunciationAssessmentScoreResult
            pronunciationScore={pronunciationAssessment?.pronunciationScore}
            accuracyScore={pronunciationAssessment?.accuracyScore}
            fluencyScore={pronunciationAssessment?.fluencyScore}
            completenessScore={pronunciationAssessment?.completenessScore}
            prosodyScore={pronunciationAssessment?.prosodyScore}
            assessing={assessing}
            onAssess={assess}
          />
        </>
      )}

      <Tooltip id="recording-tooltip" />
    </div>
  );
};
