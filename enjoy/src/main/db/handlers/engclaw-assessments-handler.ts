import { ipcMain, IpcMainEvent } from "electron";
import { EngclawAssessment, Recording } from "@main/db/models";

class EngclawAssessmentsHandler {
  private async findOne(_event: IpcMainEvent, recordingId: string) {
    if (!recordingId) return null;
    const assessment = await EngclawAssessment.findOne({
      where: { recordingId },
    });
    return assessment ? assessment.toJSON() : null;
  }

  private async destroy(_event: IpcMainEvent, recordingId: string) {
    if (!recordingId) return;
    await EngclawAssessment.destroy({ where: { recordingId } });
  }

  private async destroyOrphans(_event: IpcMainEvent) {
    const recordings = await Recording.scope("withoutDeleted").findAll({
      attributes: ["id"],
    });
    const aliveIds = new Set(recordings.map((r) => r.id));
    const rows = await EngclawAssessment.findAll({ attributes: ["id", "recordingId"] });
    for (const row of rows) {
      if (!aliveIds.has(row.recordingId)) {
        await row.destroy();
      }
    }
  }

  register() {
    ipcMain.handle("engclaw-assessments-find-one", this.findOne);
    ipcMain.handle("engclaw-assessments-destroy", this.destroy);
    ipcMain.handle("engclaw-assessments-destroy-orphans", this.destroyOrphans);
  }

  unregister() {
    ipcMain.removeHandler("engclaw-assessments-find-one");
    ipcMain.removeHandler("engclaw-assessments-destroy");
    ipcMain.removeHandler("engclaw-assessments-destroy-orphans");
  }
}

export const engclawAssessmentsHandler = new EngclawAssessmentsHandler();
