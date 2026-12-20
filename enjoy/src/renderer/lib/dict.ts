import * as cheerio from "cheerio";

const MIME: Record<string, string> = {
  css: "text/css",
  img: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  spx: "audio/x-speex",
  wav: "audio/wav",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  m4a: "audio/mp4",
  js: "text/javascript",
};

const extensionOf = (filename: string, fallback: string) => {
  const match = /\.([^./?#]+)(?:[?#].*)?$/.exec(filename || "");
  return (match?.[1] || fallback).toLowerCase();
};

export const dictMimeType = (filename: string, fallback = "audio/mpeg") => {
  const ext = extensionOf(filename, "");
  return MIME[ext] || fallback;
};

const decodeBase64 = (data: string): Uint8Array => {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
};

/**
 * Decode a base64 dictionary resource straight into an in-memory blob URL
 * (no `data:` fetch round-trip). Returns "" for missing data.
 */
export const createDictResourceUrl = (data: string, mime: string) => {
  if (!data) return "";
  try {
    const blob = new Blob([decodeBase64(data)], { type: mime });
    return URL.createObjectURL(blob);
  } catch {
    return "";
  }
};

const decodeResourceText = (data: string) => {
  if (!data) return "";
  try {
    return new TextDecoder("utf-8").decode(decodeBase64(data));
  } catch {
    return "";
  }
};

export type NormalizedDictResult = {
  html: string;
  /** Blob URLs for dictionary scripts, injected after the HTML is in the DOM. */
  scripts: string[];
};

export class DictDefinitionNormalizer {
  $: cheerio.CheerioAPI;
  urls: string[] = [];
  scripts: string[] = [];
  onReadResource: (key: string) => Promise<string>;

  constructor({
    onReadResource,
  }: {
    onReadResource: (key: string) => Promise<string>;
  }) {
    this.onReadResource = onReadResource;
  }

  async createUrl(mime: string, data: string) {
    const url = createDictResourceUrl(data, mime);
    if (url) this.urls.push(url);
    return url;
  }

  async readResource(key: string) {
    try {
      return (await this.onReadResource(key)) || "";
    } catch {
      return "";
    }
  }

  async normalizeImages() {
    const imgs = this.$("img[src]").toArray();
    await Promise.all(
      imgs.map(async (img) => {
        const $img = this.$(img);
        const src = $img.attr("src");
        if (!src) return;

        const paths = /^file:\/\/(.*)/.exec(src);
        const key = paths ? paths[1] : src;
        const data = await this.readResource(key);
        if (!data) return;

        const url = await this.createUrl(
          MIME[extensionOf(key, "img")] || "application/octet-stream",
          data
        );
        if (!url) return;
        $img.attr("src", url).attr("_src", src);
      })
    );
  }

  /**
   * Inline stylesheets as `<style>` elements synchronously, preserving the
   * original `<link>` order. This is what makes dictionary scripts (which
   * probe computed CSS, e.g. LM5Switch.js checking `.pagetitle`'s
   * border-top-style) observe a fully styled document.
   */
  async normalizeStyles() {
    const links = this.$("link[rel=stylesheet]").toArray();
    const entries = await Promise.all(
      links.map(async (link) => {
        const $link = this.$(link);
        const href = $link.attr("href");
        if (!href || href.startsWith("/assets/styles")) return null;

        const data = await this.readResource(href);
        return {
          $link,
          href,
          css: decodeResourceText(data),
        };
      })
    );

    for (const entry of entries) {
      if (!entry) continue;
      if (!entry.css) {
        entry.$link.remove();
        continue;
      }
      entry.$link.replaceWith(
        this.$("<style>")
          .attr("data-dict-src", entry.href)
          .text(entry.css)
      );
    }
  }

  /**
   * Detach dictionary scripts from the HTML and expose them as blob URLs.
   * They are injected sequentially by the component only after the normalized
   * HTML has been committed to the iframe, avoiding script/DOM/CSS races.
   */
  async normalizeScripts() {
    this.scripts = [];
    const nodes = this.$("script[src]").toArray();
    const entries = await Promise.all(
      nodes.map(async (node) => {
        const $node = this.$(node);
        const src = $node.attr("src");
        if (!src) return null;
        const data = await this.readResource(src);
        return { $node, data };
      })
    );

    for (const entry of entries) {
      if (!entry) continue;
      entry.$node.remove();
      if (!entry.data) continue;
      const url = await this.createUrl(MIME["js"], entry.data);
      if (url) this.scripts.push(url);
    }
  }

  async normalizeAudios() {
    const links = this.$('a[href^="sound://"]').toArray();
    for (const link of links) {
      const $link = this.$(link);
      const href =
        $link.attr("_href") || ($link.attr("href") || "").substring(8);
      if (!href) continue;
      $link.attr("data-type", "audio").attr("data-source", href);
    }
  }

  async normalizeInternalLink() {
    const links = [
      ...this.$('a[href^="entry://"]').toArray(),
      ...this.$('a[href^="bword://"]').toArray(),
    ];
    for (const link of links) {
      const $link = this.$(link);
      const href =
        $link.attr("_href") || ($link.attr("href") || "").substring(8);
      const [word, hash] = href.split("#");
      if (word) {
        $link
          .attr("data-type", "jump")
          .attr("data-word", word)
          .attr("data-hash", hash || "");
      }
    }
  }

  async normalize(definition: string): Promise<NormalizedDictResult> {
    this.scripts = [];
    this.$ = cheerio.load(definition, null, false);

    await Promise.all([
      this.normalizeImages(),
      this.normalizeStyles(),
      this.normalizeAudios(),
      this.normalizeInternalLink(),
    ]);
    await this.normalizeScripts();

    return {
      html: this.$.html(),
      scripts: [...this.scripts],
    };
  }

  revoke() {
    this.urls.forEach((url) => {
      try {
        URL.revokeObjectURL(url);
      } catch {}
    });
    this.urls = [];
  }
}
