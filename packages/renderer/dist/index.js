"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/index.ts
var index_exports = {};
__export(index_exports, {
  canonicalSpeakAudioUrl: () => canonicalSpeakAudioUrl,
  clearHivemojiMissCacheForTests: () => clearHivemojiMissCacheForTests,
  createHiveRenderer: () => createHiveRenderer,
  enableHivemojiMissReplacementForTests: () => enableHivemojiMissReplacementForTests,
  installHivemojiMissHandler: () => installHivemojiMissHandler,
  markHivemojiMissForTests: () => markHivemojiMissForTests,
  renderHiveMarkdown: () => renderHiveMarkdown
});
module.exports = __toCommonJS(index_exports);
var import_content_renderer = require("@hiveio/content-renderer");
var import_isomorphic_dompurify = __toESM(require("isomorphic-dompurify"));

// src/speakAudio.ts
function canonicalSpeakAudioUrl(url) {
  let u;
  try {
    u = new URL(url.replace(/&amp;/gi, "&").trim());
  } catch {
    return null;
  }
  if (!/^(www\.)?3speak\.tv$/i.test(u.hostname)) return null;
  if (/^\/audio\/?$/.test(u.pathname)) {
    const id = u.searchParams.get("play")?.match(/^@?[a-z0-9.-]+\/([A-Za-z0-9-]+)$/i)?.[1];
    return id ? `https://audio.3speak.tv/play?a=${id}` : null;
  }
  const list = u.pathname.match(/^\/playlist\/([A-Za-z0-9-]{8,64})\/?$/)?.[1];
  return list ? `https://audio.3speak.tv/play?list=${list}` : null;
}

// src/index.ts
var DEFAULT_IPFS_GATEWAY = "https://ipfs.3speak.tv";
var DEFAULT_IPFS_FALLBACKS = [
  "https://ipfs.skatehive.app",
  "https://cloudflare-ipfs.com",
  "https://ipfs.io"
];
var DEFAULT_HIVEMOJI_BASE_URL = "https://hivemoji.hivelytics.io";
var HIVEMOJI_REGEX = /:([a-z0-9._-]+\/)?([a-z0-9._-]{1,32}):/gi;
var HIVEMOJI_SKIP_TAGS = /* @__PURE__ */ new Set([
  "script",
  "style",
  "textarea",
  "code",
  "pre",
  "kbd",
  "samp"
]);
var HIVEMOJI_MISS_CACHE_KEY = "__snapieHivemojiMissCache";
var HIVEMOJI_MISS_APPLY_KEY = "__snapieHivemojiMissApply";
function getHivemojiMissCache() {
  const root = globalThis;
  if (!root[HIVEMOJI_MISS_CACHE_KEY]) {
    root[HIVEMOJI_MISS_CACHE_KEY] = /* @__PURE__ */ new Set();
  }
  return root[HIVEMOJI_MISS_CACHE_KEY];
}
function rememberHivemojiMiss(src) {
  if (!src) return;
  const cache = getHivemojiMissCache();
  cache.add(src);
  try {
    const parsed = new URL(src, "https://placeholder.invalid");
    const upstream = parsed.searchParams.get("url");
    if (upstream) cache.add(upstream);
  } catch {
  }
}
function hasHivemojiMiss(src) {
  return getHivemojiMissCache().has(src);
}
function missReplacementEnabled() {
  return Boolean(globalThis[HIVEMOJI_MISS_APPLY_KEY]);
}
function markHivemojiMissForTests(src) {
  rememberHivemojiMiss(src);
}
function clearHivemojiMissCacheForTests() {
  getHivemojiMissCache().clear();
  delete globalThis[HIVEMOJI_MISS_APPLY_KEY];
}
function enableHivemojiMissReplacementForTests() {
  globalThis[HIVEMOJI_MISS_APPLY_KEY] = true;
}
function showHivemojiFallback(img) {
  rememberHivemojiMiss(img.getAttribute("src") || img.currentSrc || img.src);
  img.style.display = "none";
  const parent = img.parentElement;
  if (!parent) return;
  parent.classList.add("hivemoji--fallback");
  const text = parent.querySelector(".hivemoji__text");
  if (text instanceof HTMLElement) text.style.display = "inline";
}
var hivemojiMissHandlerInstalled = false;
function installHivemojiMissHandler() {
  if (hivemojiMissHandlerInstalled || typeof document === "undefined") return;
  hivemojiMissHandlerInstalled = true;
  enableHivemojiMissReplacementForTests();
  document.addEventListener("error", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLImageElement)) return;
    if (!target.classList.contains("hivemoji__img")) return;
    showHivemojiFallback(target);
  }, true);
  document.querySelectorAll("img.hivemoji__img").forEach((node) => {
    if (!(node instanceof HTMLImageElement)) return;
    if (node.complete && node.naturalWidth === 0 && node.getAttribute("src")) {
      showHivemojiFallback(node);
    }
  });
}
var DEFAULT_HIVE_FRONTENDS = [
  "peakd.com",
  "ecency.com",
  "hive.blog",
  "hiveblog.io",
  "leofinance.io",
  "3speak.tv",
  "d.tube",
  "esteem.app",
  "busy.org"
];
var DOMPURIFY_CONFIG = {
  ALLOWED_TAGS: [
    // Text formatting
    "p",
    "br",
    "span",
    "div",
    "blockquote",
    "pre",
    "code",
    "strong",
    "em",
    "b",
    "i",
    "u",
    "ins",
    "del",
    "s",
    "strike",
    "mark",
    "sub",
    "sup",
    "small",
    // Headings
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    // Lists
    "ul",
    "ol",
    "li",
    "dl",
    "dt",
    "dd",
    // Tables
    "table",
    "thead",
    "tbody",
    "tfoot",
    "tr",
    "th",
    "td",
    "caption",
    "col",
    "colgroup",
    // Links and media
    "a",
    "img",
    "video",
    "source",
    "audio",
    "iframe",
    // Other safe elements
    "hr",
    "center",
    "details",
    "summary"
  ],
  ALLOWED_ATTR: [
    "href",
    "src",
    "alt",
    "title",
    "width",
    "height",
    // `role` must stay for hivemoji (a span with role="img" plus an
    // aria-label; a generic with aria-label fails aria-prohibited-attr).
    // DOMPurify drops `role` unless listed; the attribute hook below
    // only lets role="img" through.
    "class",
    "id",
    "style",
    "target",
    "rel",
    "role",
    "controls",
    "muted",
    "preload",
    "loading",
    "loop",
    "type",
    "allowfullscreen",
    "frameborder",
    "allow",
    "scrolling",
    "colspan",
    "rowspan",
    "align",
    "valign",
    "start",
    "reversed",
    "data-dnt",
    "data-theme",
    "allowtransparency"
  ],
  ALLOWED_URI_REGEXP: /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|ipfs):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i,
  ALLOW_DATA_ATTR: false,
  ALLOW_UNKNOWN_PROTOCOLS: false,
  FORBID_TAGS: ["script", "form", "input", "button", "textarea", "select", "dialog", "object", "embed", "applet", "base", "link", "meta"],
  FORBID_ATTR: ["onerror", "onload", "onclick", "onmouseover", "onmouseout", "onmousemove", "onmouseenter", "onmouseleave", "onfocus", "onblur", "onchange", "onsubmit", "onkeydown", "onkeyup", "onkeypress"],
  KEEP_CONTENT: true,
  RETURN_TRUSTED_TYPE: false
};
import_isomorphic_dompurify.default.addHook("uponSanitizeAttribute", (_node, data) => {
  if (data.attrName === "role" && data.attrValue.trim().toLowerCase() !== "img") {
    data.keepAttr = false;
    return;
  }
  if (data.attrName === "style" && data.attrValue) {
    data.attrValue = data.attrValue.split(";").filter((decl) => !/^\s*(position|z-index)\s*:/i.test(decl)).join(";");
  }
});
import_isomorphic_dompurify.default.addHook("uponSanitizeElement", (node) => {
  if (node.nodeName && node.nodeName.toLowerCase() === "img") {
    const el = node;
    if (!el.hasAttribute("alt")) {
      el.setAttribute("alt", "");
    }
  }
});
var AUTO_LOAD_SRC_TAGS = /* @__PURE__ */ new Set(["img", "video", "source", "audio", "iframe"]);
var PRIVATE_HOSTNAME_PATTERNS = [
  /^localhost$/i,
  /\.local$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^169\.254\./,
  /^0\.0\.0\.0$/,
  /^\[?::1]?$/,
  /^\[?f[cd][0-9a-f]{2}:/i,
  /^\[?fe80:/i
];
import_isomorphic_dompurify.default.addHook("uponSanitizeAttribute", (node, data) => {
  if (data.attrName !== "src" || !data.attrValue) return;
  if (!AUTO_LOAD_SRC_TAGS.has(node.nodeName.toLowerCase())) return;
  try {
    const { hostname } = new URL(data.attrValue, "https://placeholder.invalid");
    if (PRIVATE_HOSTNAME_PATTERNS.some((re) => re.test(hostname))) {
      data.keepAttr = false;
    }
  } catch {
  }
});
var AUTOPLAY_SRC_TAGS = /* @__PURE__ */ new Set(["iframe", "audio", "video", "source"]);
var AUTOPLAY_QUERY_PARAMS = ["autoplay", "auto_play", "autostart", "auto-play", "auto-start"];
import_isomorphic_dompurify.default.addHook("uponSanitizeAttribute", (node, data) => {
  if (data.attrName !== "src" || !data.attrValue) return;
  if (!AUTOPLAY_SRC_TAGS.has(node.nodeName.toLowerCase())) return;
  if (!/^https?:\/\//i.test(data.attrValue)) return;
  try {
    const url = new URL(data.attrValue);
    let changed = false;
    for (const param of AUTOPLAY_QUERY_PARAMS) {
      if (url.searchParams.has(param)) {
        url.searchParams.delete(param);
        changed = true;
      }
    }
    if (changed) data.attrValue = url.toString();
  } catch {
  }
});
function fixMalformedCenterTags(content) {
  return content.replace(
    /<p><center>([\s\S]*?)<hr \/>([\s\S]*?)<\/center><\/p>/gi,
    (match, beforeHr, afterHr) => {
      return `<center>${beforeHr.trim()}</center><hr />${afterHr.trim()}`;
    }
  );
}
var SPEAK_AUDIO_SHARE_HREF = String.raw`https?:\/\/(?:www\.)?3speak\.tv\/(?:audio\/?\?|playlist\/)`;
function canonicalizeSpeakAudioLinks(content) {
  content = content.replace(
    new RegExp(`<a[^>]*href="(${SPEAK_AUDIO_SHARE_HREF}[^"]+)"[^>]*>(.*?)<\\/a>`, "gi"),
    (match, href, inner) => {
      const cleanHref = href.replace(/&amp;/gi, "&");
      const text = inner.replace(/<[^>]*>/g, "").replace(/&amp;/gi, "&").trim();
      if (text && text !== cleanHref) return match;
      const canon = canonicalSpeakAudioUrl(cleanHref);
      return canon ? `<a href="${canon}">${canon}</a>` : match;
    }
  );
  return content.replace(
    new RegExp(`<p>\\s*(${SPEAK_AUDIO_SHARE_HREF}[^<\\s]+)\\s*<\\/p>`, "gi"),
    (match, url) => {
      const canon = canonicalSpeakAudioUrl(url);
      return canon ? `<p>${canon}</p>` : match;
    }
  );
}
function transform3SpeakContent(content) {
  const embeddedVideos = /* @__PURE__ */ new Set();
  const embeddedAudios = /* @__PURE__ */ new Set();
  content = fixMalformedCenterTags(content);
  const SPEAK_VIDEO_ALLOW = 'allow="autoplay; encrypted-media; fullscreen; picture-in-picture"';
  content = content.replace(
    /<iframe[^>]*\bsrc="(https?:\/\/(?:play\.)?3speak\.tv\/(?:watch|embed)\?v=([^"&]+)[^"]*)"[^>]*>(?:\s*<\/iframe>)?/gi,
    (_match, _fullUrl, videoId) => {
      let decoded;
      try {
        decoded = decodeURIComponent(videoId);
      } catch {
        decoded = videoId;
      }
      if (embeddedVideos.has(decoded)) return "";
      embeddedVideos.add(decoded);
      const embedUrl = `https://play.3speak.tv/watch?v=${decoded}&mode=iframe&captions=0&layout=desktop`;
      return `<div class="video-container"><iframe src="${embedUrl}" ${SPEAK_VIDEO_ALLOW} allowfullscreen></iframe></div>`;
    }
  );
  const isAutoLinkedUrl = (fullUrl, innerHtml) => {
    const textOnly = innerHtml.replace(/<[^>]*>/g, "").trim();
    const clean = fullUrl.replace(/&amp;/gi, "&").trim();
    return textOnly === clean || textOnly === fullUrl.trim();
  };
  content = content.replace(
    /<a[^>]*href="(https?:\/\/(?:www\.)?3speak\.tv\/(?:watch|shorts)\?v=([^"&]+)[^"]*)"[^>]*>(.*?)<\/a>/g,
    (match, fullUrl, videoId, innerHtml) => {
      if (!isAutoLinkedUrl(fullUrl, innerHtml)) return match;
      if (embeddedVideos.has(videoId)) return match;
      embeddedVideos.add(videoId);
      const embedUrl = `https://play.3speak.tv/watch?v=${videoId}&mode=iframe&captions=0&layout=desktop`;
      return `<div class="video-container"><iframe src="${embedUrl}" ${SPEAK_VIDEO_ALLOW} allowfullscreen></iframe></div>`;
    }
  );
  content = content.replace(
    /<a[^>]*href="(https?:\/\/play\.3speak\.tv\/watch\?v=([^"&]+)[^"]*)"[^>]*>(.*?)<\/a>/g,
    (match, fullUrl, videoId, innerHtml) => {
      if (!isAutoLinkedUrl(fullUrl, innerHtml)) return match;
      if (embeddedVideos.has(videoId)) return match;
      embeddedVideos.add(videoId);
      const embedUrl = `https://play.3speak.tv/watch?v=${videoId}&mode=iframe&captions=0&layout=desktop`;
      return `<div class="video-container"><iframe src="${embedUrl}" ${SPEAK_VIDEO_ALLOW} allowfullscreen></iframe></div>`;
    }
  );
  content = content.replace(
    /<a[^>]*href="(https?:\/\/play\.3speak\.tv\/embed\?v=([^"&]+)[^"]*)"[^>]*>(.*?)<\/a>/g,
    (match, fullUrl, videoId, innerHtml) => {
      if (!isAutoLinkedUrl(fullUrl, innerHtml)) return match;
      if (embeddedVideos.has(videoId)) return match;
      embeddedVideos.add(videoId);
      const embedUrl = `https://play.3speak.tv/embed?v=${videoId}&mode=iframe&captions=0&layout=desktop`;
      return `<div class="video-container"><iframe src="${embedUrl}" ${SPEAK_VIDEO_ALLOW} allowfullscreen></iframe></div>`;
    }
  );
  content = canonicalizeSpeakAudioLinks(content);
  content = content.replace(
    /<a[^>]*href="(https?:\/\/audio\.3speak\.tv\/play\?[^"]+)"[^>]*>.*?<\/a>/g,
    (match, fullUrl) => {
      let dedupeKey;
      try {
        const u = new URL(fullUrl.replace(/&amp;/gi, "&").replace(/^http:/i, "https:"));
        dedupeKey = u.searchParams.get("a") || u.searchParams.get("cid") || u.toString();
      } catch {
        dedupeKey = fullUrl;
      }
      if (embeddedAudios.has(dedupeKey)) return match;
      embeddedAudios.add(dedupeKey);
      let embedUrl;
      try {
        const u = new URL(fullUrl.replace(/&amp;/gi, "&").replace(/^http:/i, "https:"));
        u.searchParams.set("mode", "compact");
        u.searchParams.set("iframe", "1");
        embedUrl = u.toString();
      } catch {
        embedUrl = fullUrl;
      }
      return `<div class="audio-container"><iframe src="${embedUrl}" loading="lazy" allow="autoplay; encrypted-media" allowtransparency="true"></iframe></div>`;
    }
  );
  content = content.replace(
    /<p>\s*(https?:\/\/audio\.3speak\.tv\/play\?[^<\s]+)\s*<\/p>/gi,
    (match, url) => {
      let dedupeKey;
      try {
        const u = new URL(url.replace(/^http:/i, "https:"));
        dedupeKey = u.searchParams.get("a") || u.searchParams.get("cid") || u.toString();
      } catch {
        return match;
      }
      if (!dedupeKey || embeddedAudios.has(dedupeKey)) return match;
      embeddedAudios.add(dedupeKey);
      let embedUrl;
      try {
        const u = new URL(url.replace(/^http:/i, "https:"));
        u.searchParams.set("mode", "compact");
        u.searchParams.set("iframe", "1");
        embedUrl = u.toString();
      } catch {
        embedUrl = url;
      }
      return `<div class="audio-container"><iframe src="${embedUrl}" loading="lazy" allow="autoplay; encrypted-media" allowtransparency="true"></iframe></div>`;
    }
  );
  return content;
}
function transformTwitterContent(content) {
  const embeddedTweets = /* @__PURE__ */ new Set();
  const twitterRegex = /<a[^>]*href="(https?:\/\/(?:twitter\.com|x\.com)\/([^/]+)\/status\/(\d+)[^"]*)"[^>]*>.*?<\/a>/gi;
  content = content.replace(twitterRegex, (match, fullUrl, username, tweetId) => {
    if (embeddedTweets.has(tweetId)) return match;
    embeddedTweets.add(tweetId);
    return `<div class="twitter-embed-container" style="max-width: 550px;">
            <iframe 
                src="https://platform.twitter.com/embed/Tweet.html?id=${tweetId}&dnt=true" 
                width="550" 
                height="250" 
                frameborder="0" 
                scrolling="no" 
                allowtransparency="true"
                loading="lazy"
                style="border: 1px solid #ccc; border-radius: 12px;">
            </iframe>
        </div>`;
  });
  const plainTwitterRegex = /(?<![">])(https?:\/\/(?:twitter\.com|x\.com)\/([^/\s]+)\/status\/(\d+))(?![^<]*<\/a>)/gi;
  content = content.replace(plainTwitterRegex, (match, fullUrl, username, tweetId) => {
    if (embeddedTweets.has(tweetId)) return match;
    embeddedTweets.add(tweetId);
    return `<div class="twitter-embed-container" style="max-width: 550px;">
            <iframe 
                src="https://platform.twitter.com/embed/Tweet.html?id=${tweetId}&dnt=true" 
                width="550" 
                height="250" 
                frameborder="0" 
                scrolling="no" 
                allowtransparency="true"
                loading="lazy"
                style="border: 1px solid #ccc; border-radius: 12px;">
            </iframe>
        </div>`;
  });
  return content;
}
function transformInstagramContent(content) {
  const embeddedPosts = /* @__PURE__ */ new Set();
  const instagramRegex = /<a[^>]*href="(https?:\/\/(?:www\.)?instagram\.com\/(?:p|reel|tv)\/([a-zA-Z0-9_-]+)[^"]*)"[^>]*>.*?<\/a>/gi;
  content = content.replace(instagramRegex, (match, fullUrl, postCode) => {
    if (embeddedPosts.has(postCode)) return match;
    embeddedPosts.add(postCode);
    return `<div class="instagram-embed-container">
            <iframe 
                src="https://www.instagram.com/p/${postCode}/embed" 
                width="400" 
                height="480" 
                frameborder="0" 
                scrolling="no" 
                allowtransparency="true"
                loading="lazy">
            </iframe>
        </div>`;
  });
  const plainInstagramRegex = /(?<![">])(https?:\/\/(?:www\.)?instagram\.com\/(?:p|reel|tv)\/([a-zA-Z0-9_-]+)[^\s<]*)(?![^<]*<\/a>)/gi;
  content = content.replace(plainInstagramRegex, (match, fullUrl, postCode) => {
    if (embeddedPosts.has(postCode)) return match;
    embeddedPosts.add(postCode);
    return `<div class="instagram-embed-container">
            <iframe 
                src="https://www.instagram.com/p/${postCode}/embed" 
                width="400" 
                height="480" 
                frameborder="0" 
                scrolling="no" 
                allowtransparency="true"
                loading="lazy">
            </iframe>
        </div>`;
  });
  return content;
}
function transformIPFSContent(content, ipfsGateway, fallbackGateways) {
  const genericIframeRegex = /<iframe[^>]*\ssrc="https?:\/\/[^"]+\/ipfs\/([a-zA-Z0-9\-_.?=&]+)"[^>]*>[\s\S]*?<\/iframe>/gi;
  return content.replace(genericIframeRegex, (_match, videoID) => {
    const sources = [ipfsGateway, ...fallbackGateways].map((gw) => `<source src="${gw}/ipfs/${videoID}" type="video/mp4">`).join("\n                    ");
    return `<video controls muted preload="none" loading="lazy">
                    ${sources}
                </video>`;
  });
}
function preventIPFSDownloads(content) {
  return content.replace(
    /<a href="(https?:\/\/[^"]*(?:ipfs|bafy|Qm)[^"]*)"([^>]*)>/gi,
    '<a href="$1" target="_blank" rel="noopener noreferrer"$2>'
  );
}
function normalizeHivemojiOwner(owner) {
  if (!owner) return null;
  const normalized = String(owner).replace(/^@/, "").trim();
  return normalized.length > 0 ? normalized : null;
}
function buildHivemojiUrl(baseUrl, owner, name) {
  return `${baseUrl}/@${encodeURIComponent(owner)}/@${encodeURIComponent(name)}`;
}
function createHivemojiFallbackElement(doc, altText) {
  const span = doc.createElement("span");
  span.className = "hivemoji hivemoji--fallback";
  span.setAttribute("role", "img");
  span.setAttribute("aria-label", altText);
  const text = doc.createElement("span");
  text.className = "hivemoji__text";
  text.textContent = altText;
  text.style.display = "inline";
  span.style.display = "inline-flex";
  span.style.alignItems = "center";
  span.style.verticalAlign = "middle";
  span.style.margin = "0 0.05em";
  span.append(text);
  return span;
}
function createHivemojiElement(doc, baseUrl, owner, name, altText) {
  const src = buildHivemojiUrl(baseUrl, owner, name);
  if (missReplacementEnabled() && hasHivemojiMiss(src)) {
    return createHivemojiFallbackElement(doc, altText);
  }
  const span = doc.createElement("span");
  span.className = "hivemoji";
  span.setAttribute("role", "img");
  span.setAttribute("aria-label", altText);
  const text = doc.createElement("span");
  text.className = "hivemoji__text";
  text.textContent = altText;
  text.style.display = "none";
  const img = doc.createElement("img");
  img.className = "hivemoji__img";
  img.setAttribute("src", src);
  img.setAttribute("alt", "");
  img.setAttribute("aria-hidden", "true");
  img.setAttribute("loading", "lazy");
  img.setAttribute("decoding", "async");
  img.style.display = "inline-block";
  img.style.width = "1em";
  img.style.height = "1em";
  img.style.maxWidth = "none";
  img.style.maxHeight = "none";
  img.style.margin = "0";
  img.style.objectFit = "contain";
  img.style.verticalAlign = "middle";
  span.style.display = "inline-flex";
  span.style.alignItems = "center";
  span.style.verticalAlign = "middle";
  span.style.margin = "0 0.05em";
  span.append(text, img);
  return span;
}
function transformHivemojiContent(content, options) {
  if (!content || !content.includes(":")) {
    return import_isomorphic_dompurify.default.sanitize(content, DOMPURIFY_CONFIG);
  }
  HIVEMOJI_REGEX.lastIndex = 0;
  if (!HIVEMOJI_REGEX.test(content)) {
    HIVEMOJI_REGEX.lastIndex = 0;
    return import_isomorphic_dompurify.default.sanitize(content, DOMPURIFY_CONFIG);
  }
  HIVEMOJI_REGEX.lastIndex = 0;
  const fragment = import_isomorphic_dompurify.default.sanitize(content, {
    ...DOMPURIFY_CONFIG,
    RETURN_DOM_FRAGMENT: true
  });
  const doc = fragment.ownerDocument;
  const root = fragment;
  if (!doc) {
    return import_isomorphic_dompurify.default.sanitize(content, DOMPURIFY_CONFIG);
  }
  const showText = doc.defaultView?.NodeFilter?.SHOW_TEXT ?? 4;
  const walker = doc.createTreeWalker(root, showText);
  const nodes = [];
  while (walker.nextNode()) {
    nodes.push(walker.currentNode);
  }
  const defaultOwner = normalizeHivemojiOwner(options.defaultOwner);
  for (const node of nodes) {
    const text = node.nodeValue;
    if (!text || !text.includes(":")) continue;
    const parent = node.parentElement;
    if (!parent) continue;
    if (HIVEMOJI_SKIP_TAGS.has(parent.tagName.toLowerCase())) continue;
    let changed = false;
    let lastIndex = 0;
    HIVEMOJI_REGEX.lastIndex = 0;
    const frag = doc.createDocumentFragment();
    for (const match of text.matchAll(HIVEMOJI_REGEX)) {
      const [full, ownerPart, name] = match;
      const ownerCandidate = ownerPart ? ownerPart.slice(0, -1) : defaultOwner;
      const owner = normalizeHivemojiOwner(ownerCandidate);
      if (!owner) continue;
      if (owner.toLowerCase() === String(name).toLowerCase()) continue;
      const index = match.index ?? 0;
      const before = text.slice(lastIndex, index);
      if (before) {
        frag.append(doc.createTextNode(before));
      }
      frag.append(createHivemojiElement(doc, options.baseUrl, owner, name, full));
      lastIndex = index + full.length;
      changed = true;
    }
    if (!changed) continue;
    const tail = text.slice(lastIndex);
    if (tail) {
      frag.append(doc.createTextNode(tail));
    }
    node.replaceWith(frag);
  }
  const container = doc.createElement("div");
  container.appendChild(fragment);
  return container.innerHTML;
}
function convertHiveUrlsToInternal(content, hiveFrontends, internalPrefix) {
  const frontendsPattern = hiveFrontends.map((domain) => domain.replace(".", "\\.")).join("|");
  const hiveUrlRegex = new RegExp(
    `<a href="https?:\\/\\/(?:www\\.)?(${frontendsPattern})\\/((?:[^/]+\\/)?@([a-z0-9.-]+)\\/([a-z0-9-]+))"([^>]*)>`,
    "gi"
  );
  return content.replace(hiveUrlRegex, (match, frontend, fullPath, author, permlink, attributes) => {
    const internalUrl = `${internalPrefix}/@${author}/${permlink}`;
    return `<a href="${internalUrl}"${attributes}>`;
  });
}
function createHiveRenderer(options = {}) {
  const {
    baseUrl = "https://hive.blog/",
    ipfsGateway = DEFAULT_IPFS_GATEWAY,
    ipfsFallbackGateways = DEFAULT_IPFS_FALLBACKS,
    usertagUrlFn = (account) => "/@" + account,
    hashtagUrlFn = (hashtag) => "/trending/" + hashtag,
    additionalHiveFrontends = [],
    convertHiveUrls = true,
    internalUrlPrefix = "",
    assetsWidth = 540,
    assetsHeight = 380,
    imageProxyFn,
    enableHivemoji = false,
    hivemojiBaseUrl = DEFAULT_HIVEMOJI_BASE_URL,
    hivemojiDefaultOwner
  } = options;
  const hiveFrontends = [...DEFAULT_HIVE_FRONTENDS, ...additionalHiveFrontends];
  const defaultImageProxy = (url) => {
    try {
      if (url.includes("ipfs")) {
        const parts = url.split("/ipfs/");
        if (parts[1]) {
          return `https://ipfs.io/ipfs/${parts[1]}`;
        }
      }
      return url;
    } catch {
      return url;
    }
  };
  const renderer = new import_content_renderer.DefaultRenderer({
    baseUrl,
    breaks: true,
    // DefaultRenderer has no iframe whitelist option — it blocks all raw iframes.
    // We skip its sanitization and rely on DOMPurify (below) for XSS protection.
    skipSanitization: true,
    allowInsecureScriptTags: false,
    addNofollowToLinks: true,
    doNotShowImages: false,
    assetsWidth,
    assetsHeight,
    imageProxyFn: imageProxyFn || defaultImageProxy,
    usertagUrlFn,
    hashtagUrlFn,
    isLinkSafeFn: () => true,
    addExternalCssClassToMatchingLinksFn: () => true,
    ipfsPrefix: ipfsGateway
  });
  return function renderHiveMarkdown2(markdown, context = {}) {
    let html = renderer.render(markdown);
    html = transform3SpeakContent(html);
    html = transformIPFSContent(html, ipfsGateway, ipfsFallbackGateways);
    html = transformTwitterContent(html);
    html = transformInstagramContent(html);
    html = preventIPFSDownloads(html);
    if (convertHiveUrls) {
      html = convertHiveUrlsToInternal(html, hiveFrontends, internalUrlPrefix);
    }
    if (enableHivemoji) {
      const defaultEmojiOwner = context.defaultEmojiOwner || hivemojiDefaultOwner;
      html = transformHivemojiContent(html, {
        baseUrl: hivemojiBaseUrl,
        defaultOwner: defaultEmojiOwner
      });
    }
    return import_isomorphic_dompurify.default.sanitize(html, DOMPURIFY_CONFIG);
  };
}
var renderHiveMarkdown = createHiveRenderer();
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  canonicalSpeakAudioUrl,
  clearHivemojiMissCacheForTests,
  createHiveRenderer,
  enableHivemojiMissReplacementForTests,
  installHivemojiMissHandler,
  markHivemojiMissForTests,
  renderHiveMarkdown
});
//# sourceMappingURL=index.js.map