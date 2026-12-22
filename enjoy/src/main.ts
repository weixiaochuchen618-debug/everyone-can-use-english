import { app, BrowserWindow, protocol } from "electron";
import path from "path";
import fs from "fs-extra";
import { Readable } from "node:stream";
import settings from "@main/settings";
import log from "@main/logger";
import mainWindow from "@main/window";
import ElectronSquirrelStartup from "electron-squirrel-startup";
import contextMenu from "electron-context-menu";
import Bugsnag from "@bugsnag/electron";
import { t } from "i18next";
import { Client } from "./api";
import engclawManager from "@main/engclaw/manager";
import kokoroManager from "@main/kokoro/manager";
import qwen3Manager from "@main/qwen3/manager";

const logger = log.scope("main");

const initBugsnag = async () => {
  if (!app.isPackaged) return;
  const webApi = new Client({
    baseUrl: settings.apiUrl(),
    logger,
  });
  try {
    const apiKey = await webApi.config("bugsnag_api_key");
    if (!apiKey) return;

    Bugsnag.start({ apiKey: apiKey.bugsnagApiKey });
  } catch (err) {
    logger.error(err);
  }
};

app.commandLine.appendSwitch("enable-features", "SharedArrayBuffer");

if (!app.isPackaged) {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch("disable-software-rasterizer");
}

initBugsnag();

// Add context menu
contextMenu({
  showSearchWithGoogle: false,
  showInspectElement: false,
  showLookUpSelection: false,
  showLearnSpelling: false,
  showSelectAll: false,
  labels: {
    copy: t("copy"),
    cut: t("cut"),
    paste: t("paste"),
    selectAll: t("selectAll"),
  },
  shouldShowMenu: (_event, params) => {
    return params.isEditable || !!params.selectionText;
  },
  prepend: (
    _defaultActions,
    parameters,
    browserWindow: BrowserWindow,
    _event
  ) => [
    {
      label: t("lookup"),
      visible:
        parameters.selectionText.trim().length > 0 &&
        !parameters.selectionText.trim().includes(" "),
      click: () => {
        const { x, y, selectionText } = parameters;
        browserWindow.webContents.send("on-lookup", selectionText, "", {
          x,
          y,
        });
      },
    },
    {
      label: t("aiTranslate"),
      visible: parameters.selectionText.trim().length > 0,
      click: () => {
        const { x, y, selectionText } = parameters;
        browserWindow.webContents.send("on-translate", selectionText, { x, y });
      },
    },
  ],
});

// Handle creating/removing shortcuts on Windows when installing/uninstalling.
if (ElectronSquirrelStartup) {
  app.quit();
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: "enjoy",
    privileges: {
      standard: true,
      secure: true,
      bypassCSP: true,
      allowServiceWorkers: true,
      supportFetchAPI: true,
      stream: true,
      codeCache: true,
      corsEnabled: true,
    },
  },
]);

const ENJOY_PROTOCOL_MIME_TYPES: Record<string, string> = {
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".oga": "audio/ogg",
  ".opus": "audio/ogg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".flac": "audio/flac",
  ".wma": "audio/x-ms-wma",
  ".weba": "audio/webm",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mkv": "video/x-matroska",
  ".avi": "video/x-msvideo",
  ".ogv": "video/ogg",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".avif": "image/avif",
  ".pdf": "application/pdf",
  ".epub": "application/epub+zip",
  ".mobi": "application/x-mobipocket-ebook",
  ".azw3": "application/vnd.amazon.ebook",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".srt": "text/plain; charset=utf-8",
  ".vtt": "text/vtt; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".xml": "application/xml",
  ".doc": "application/msword",
  ".docx":
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx":
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".zip": "application/zip",
};

const enjoyContentType = (filePath: string) =>
  ENJOY_PROTOCOL_MIME_TYPES[path.extname(filePath).toLowerCase()] ||
  "application/octet-stream";

type EnjoyByteRange = { start: number; end: number };

/**
 * Parse a single HTTP byte range (`bytes=start-end`, `bytes=start-`,
 * `bytes=-suffix`). Returns `null` when the header should be ignored (unknown
 * unit / malformed syntax) and `"invalid"` when it is unsatisfiable (416).
 */
const parseEnjoyByteRange = (
  header: string,
  total: number
): EnjoyByteRange | "invalid" | null => {
  const unit = /^bytes=(.*)$/i.exec(header.trim());
  if (!unit) return null;
  // Browsers and media stacks request a single range; for multi-range
  // requests fall back to the first range.
  const spec = unit[1].split(",")[0].trim();
  const parts = /^(\d*)-(\d*)$/.exec(spec);
  if (!parts) return null;
  const [, rawStart, rawEnd] = parts;
  if (rawStart === "" && rawEnd === "") return null;
  if (total <= 0) return "invalid";

  let start: number;
  let end: number;
  if (rawStart === "") {
    const suffix = Number(rawEnd);
    if (!Number.isFinite(suffix) || suffix <= 0) return "invalid";
    start = Math.max(0, total - suffix);
    end = total - 1;
  } else {
    start = Number(rawStart);
    if (!Number.isFinite(start) || start < 0) return "invalid";
    end = rawEnd === "" ? total - 1 : Math.min(Number(rawEnd), total - 1);
    if (!Number.isFinite(end) || start > end) return "invalid";
  }
  if (start >= total) return "invalid";
  return { start, end };
};

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.on("ready", async () => {
  if (!app.isPackaged) {
    import("electron-devtools-installer")
      .then((mymodule: any) => {
        const installExtension = mymodule.default.default; // Default export
        installExtension(mymodule.default.REACT_DEVELOPER_TOOLS, {
          loadExtensionOptions: {
            allowFileAccess: true,
          },
        }); // replace param with the ext ID of your choice
      })
      .catch((err) => console.log("An error occurred: ", err));
  }

  protocol.handle("enjoy", async (request) => {
    let filePath = request.url.replace("enjoy://", "");
    if (
      filePath.match(
        /library\/(audios|videos|recordings|speeches|segments|documents)/g
      )
    ) {
      filePath = filePath.replace("library/", "");
      filePath = path.join(settings.userDataPath(), filePath);
    } else if (filePath.startsWith("library")) {
      filePath = filePath.replace("library/", "");
      filePath = path.join(settings.libraryPath(), filePath);
    }

    try {
      const stat = await fs.stat(filePath);
      if (!stat.isFile()) {
        return new Response(null, { status: 404 });
      }
      const total = stat.size;
      const contentType = enjoyContentType(filePath);
      const rangeHeader = request.headers.get("range");
      const range = rangeHeader
        ? parseEnjoyByteRange(rangeHeader, total)
        : null;

      if (range === "invalid") {
        return new Response(null, {
          status: 416,
          headers: {
            "Content-Range": `bytes */${total}`,
            "Accept-Ranges": "bytes",
          },
        });
      }

      if (range) {
        // Answer partial requests with 206 so Chromium's media element marks
        // the resource as seekable (audio.currentTime = start works).
        const { start, end } = range;
        const headers = {
          "Content-Type": contentType,
          "Content-Length": String(end - start + 1),
          "Content-Range": `bytes ${start}-${end}/${total}`,
          "Accept-Ranges": "bytes",
        };
        const body =
          request.method === "HEAD"
            ? null
            : (Readable.toWeb(
                fs.createReadStream(filePath, { start, end })
              ) as any);
        return new Response(body, { status: 206, headers });
      }

      const headers = {
        "Content-Type": contentType,
        "Content-Length": String(total),
        "Accept-Ranges": "bytes",
      };
      const body =
        request.method === "HEAD"
          ? null
          : (Readable.toWeb(fs.createReadStream(filePath)) as any);
      return new Response(body, { status: 200, headers });
    } catch (err) {
      logger.warn("Failed to serve enjoy:// resource", request.url, err);
      return new Response(null, { status: 404 });
    }
  });

  mainWindow.init();
});

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on("window-all-closed", () => {
  app.quit();
});

app.on("activate", () => {
  // On OS X it's common to re-create a window in the app when the
  // dock icon is clicked and there are no other windows open.
  if (BrowserWindow.getAllWindows().length === 0) {
    mainWindow.init();
  }
});

// Clean up cache folder before quit
app.on("before-quit", () => {
  try {
    engclawManager.shutdown();
  } catch (err) {}
  try {
    kokoroManager.shutdown();
  } catch (err) {}
  try {
    qwen3Manager.shutdown();
  } catch (err) {}
  try {
    fs.emptyDirSync(settings.cachePath());
  } catch (err) {}
});
