import { useContext, useState } from "react";
import { useTranslation } from "react-i18next";
import { Switch, toast } from "@renderer/components/ui";
import { AppSettingsProviderContext } from "@renderer/context";
import {
  engclawErrorMessage,
  engclawStageLabel,
  useEngclawStatus,
} from "@renderer/hooks";

export const PronunciationEngineSettings = () => {
  const { i18n } = useTranslation();
  const { EnjoyApp } = useContext(AppSettingsProviderContext);
  const status = useEngclawStatus();
  const [busy, setBusy] = useState(false);
  const zh = (i18n.language || "en").toLowerCase().startsWith("zh");
  const L = (zhText: string, enText: string) => (zh ? zhText : enText);

  const enabled = Boolean(status?.enabled);

  const setEnabled = async (next: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      await EnjoyApp.engclaw.setEnabled(next);
      if (next) {
        toast.success(L("已启用 Engclaw 本地引擎", "Engclaw local engine enabled"));
      } else {
        toast.success(L("已切回 Azure 评估", "Switched back to Azure"));
      }
    } catch (err: any) {
      toast.error(engclawErrorMessage(err, zh));
    } finally {
      setBusy(false);
    }
  };

  const statusText = () => {
    if (!enabled) return L("Azure", "Azure");
    if (!status) return L("读取中…", "Checking…");
    switch (status.workerState) {
      case "starting":
      case "loading-models":
        return engclawStageLabel(status.stage, zh);
      case "ready":
        return L("就绪", "Ready");
      case "busy":
        return engclawStageLabel(status.stage, zh);
      case "error":
        return L("不可用", "Unavailable");
      default:
        return L("未启动", "Stopped");
    }
  };

  return (
    <div className="py-4 space-y-3">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="mb-1 font-medium">
            {L("发音评估引擎", "Pronunciation assessment engine")}
          </div>
          <div className="text-sm text-muted-foreground">
            {L(
              "默认使用 Azure；启用后改用 Engclaw 本地引擎（离线，英语，最长 5 分钟）。",
              "Default: Azure. Enable to use the local Engclaw engine (offline, English, up to 5 minutes)."
            )}
          </div>
        </div>
        <Switch
          aria-label="Engclaw local pronunciation engine"
          checked={enabled}
          disabled={busy}
          onCheckedChange={setEnabled}
        />
      </div>

      <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>
          {L("状态：", "Status: ")}
          <span className="font-medium text-foreground">{statusText()}</span>
        </span>
        {enabled && status?.engineName && <span>{status.engineName}</span>}
        {enabled && status?.initMs != null && (
          <span>
            {L("加载", "Init")} {(status.initMs / 1000).toFixed(1)}s
          </span>
        )}
      </div>

      {enabled && status?.workerState === "error" && status.error && (
        <div className="text-xs text-destructive">{status.error}</div>
      )}
    </div>
  );
};
