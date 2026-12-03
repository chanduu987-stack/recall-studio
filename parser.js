// Deterministic URL, metadata, tag, and prompt extraction engine (Zero AI cost)
import { APP_CONFIG } from "./config.js";

const URL_REGEX = /(https?:\/\/[^\s,<>()"]+)|(www\.[^\s,<>()"]+)/gi;

/**
 * Extract one or more unique, normalized URLs from raw input text.
 */
export function extractUrls(rawText = "") {
  const matches = rawText.match(URL_REGEX) || [];
  const seen = new Set();
  const urls = [];

  for (let raw of matches) {
    let clean = raw.replace(/[).,;!?]+$/, "").trim();
    if (!/^https?:\/\//i.test(clean)) {
      clean = "https://" + clean;
    }
    try {
      const parsed = new URL(clean);
      const normalized = parsed.href;
      if (!seen.has(normalized)) {
        seen.add(normalized);
        urls.push(normalized);
      }
    } catch {
      // Skip malformed tokens
    }
  }
  return urls;
}

/**
 * Identify source platform and extract clean domain/slug metadata.
 */
export function detectPlatform(urlStr) {
  try {
    const u = new URL(urlStr);
    const host = u.hostname.replace(/^www\./i, "").toLowerCase();

    if (host === "youtube.com" || host === "m.youtube.com" || host === "youtu.be") {
      const videoId = extractYouTubeId(u);
      return {
        platform: "YouTube",
        host,
        videoId,
        supportsFreeMetadata: Boolean(videoId)
      };
    }
    if (host === "instagram.com" || host.endsWith(".instagram.com")) {
      return {
        platform: "Instagram",
        host,
        videoId: null,
        supportsFreeMetadata: false
      };
    }
    if (host === "linkedin.com" || host.endsWith(".linkedin.com") || host === "lnkd.in") {
      return {
        platform: "LinkedIn",
        host,
        videoId: null,
        supportsFreeMetadata: false
      };
    }
    return {
      platform: "Website",
      host,
      videoId: null,
      supportsFreeMetadata: false
    };
  } catch {
    return { platform: "Website", host: "", videoId: null, supportsFreeMetadata: false };
  }
}

export function extractYouTubeId(urlObj) {
  const host = urlObj.hostname.replace(/^www\./i, "").toLowerCase();
  if (host === "youtu.be") {
    return urlObj.pathname.split("/").filter(Boolean)[0] || null;
  }
  const v = urlObj.searchParams.get("v");
  if (v) return v;
  const parts = urlObj.pathname.split("/").filter(Boolean);
  if (["shorts", "embed", "live"].includes(parts[0]) && parts[1]) {
    return parts[1];
  }
  return null;
}

/**
 * Create a readable fallback title from a URL path slug.
 */
export function titleFromUrl(urlStr, platform) {
  try {
    const u = new URL(urlStr);
    const segments = u.pathname.split("/").filter(Boolean);
    if (platform === "Instagram") {
      if (segments[0] === "reel" || segments[0] === "p" || segments[0] === "share") {
        const kind = segments[0] === "reel" ? "Reel" : segments[0] === "share" ? "Shared Post" : "Post";
        return `Instagram ${kind} (${segments[1] || "Saved"})`;
      }
      return `Instagram — ${segments[0] || u.hostname}`;
    }
    if (platform === "LinkedIn") {
      const slug = segments.find((s) => s.includes("-") && s.length > 10);
      if (slug) {
        return cleanSlug(slug.replace(/-(activity|ugcPost)-\d+.*$/i, ""));
      }
      return `LinkedIn Post (${u.hostname})`;
    }
    const last = segments[segments.length - 1];
    if (last && last.length > 2) {
      return cleanSlug(last.replace(/\.[a-z0-9]{2,5}$/i, ""));
    }
    return u.hostname.replace(/^www\./i, "");
  } catch {
    return urlStr;
  }
}

function cleanSlug(slug) {
  return decodeURIComponent(slug)
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .slice(0, 110);
}

/**
 * Fetch free YouTube oEmbed metadata without any API key.
 */
export async function fetchFreeMetadata(urlStr, platformInfo) {
  if (platformInfo.platform !== "YouTube" || !platformInfo.videoId) {
    return null;
  }
  try {
    const endpoint = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(urlStr)}`;
    const res = await fetch(endpoint);
    if (!res.ok) return null;
    const data = await res.json();
    return {
      title: data.title || "",
      author: data.author_name || "",
      thumbnail: data.thumbnail_url || `https://i.ytimg.com/vi/${platformInfo.videoId}/hqdefault.jpg`
    };
  } catch {
    return {
      title: "",
      author: "",
      thumbnail: `https://i.ytimg.com/vi/${platformInfo.videoId}/hqdefault.jpg`
    };
  }
}

/**
 * Deterministic prompt extractor from user notes or pasted captions.
 * Detects:
 *  1. Lines starting with "Prompt:" or "System Prompt:"
 *  2. Fenced code blocks ```...```
 *  3. Quoted blocks >= 35 chars containing prompt cues
 */
export function extractPromptsFromText(text = "") {
  if (!text || !text.trim()) return [];
  const prompts = [];
  const seen = new Set();

  const addPrompt = (val) => {
    const cleaned = val.trim();
    if (cleaned.length >= 12 && !seen.has(cleaned.toLowerCase())) {
      seen.add(cleaned.toLowerCase());
      prompts.push(cleaned);
    }
  };

  // 1. Fenced code blocks
  const fenceRegex = /```(?:[a-zA-Z0-9_-]+)?\n([\s\S]*?)```/g;
  let m;
  while ((m = fenceRegex.exec(text)) !== null) {
    addPrompt(m[1]);
  }

  // 2. Explicit "Prompt:" lines (captures until blank line or next label)
  const labelRegex = /(?:^|[\n\s])(?:system\s+)?prompt\s*[:\-]\s*([^\n]+(?:\n(?!\s*(?:note|tag|category|url|prompt)\s*[:\-])[^\n]+)*)/gi;
  while ((m = labelRegex.exec(text)) !== null) {
    addPrompt(m[1]);
  }

  // 3. Double-quoted instructional strings
  const quoteRegex = /"([^"]{35,600})"/g;
  while ((m = quoteRegex.exec(text)) !== null) {
    if (/\b(act as|write|create|generate|summarize|analyze|build|explain|design|list)\b/i.test(m[1])) {
      addPrompt(m[1]);
    }
  }

  return prompts;
}

/**
 * Deterministic #hashtag extraction + rule-based category inference.
 */
export function autoOrganize({ url, title = "", notes = "", explicitCategory = "", explicitTags = [] }) {
  const combined = `${url} ${title} ${notes}`.toLowerCase();

  // Extract #hashtags from notes
  const hashtagMatches = (notes.match(/#[a-zA-Z0-9_-]{2,30}/g) || []).map((t) =>
    t.slice(1).toLowerCase()
  );

  const mergedTags = Array.from(
    new Set([
      ...explicitTags.map((t) => t.trim().toLowerCase()).filter(Boolean),
      ...hashtagMatches
    ])
  );

  let category = explicitCategory && explicitCategory !== "Auto" ? explicitCategory : "";
  if (!category) {
    let bestCategory = "General";
    let bestScore = 0;
    for (const [cat, keywords] of Object.entries(APP_CONFIG.CATEGORY_RULES)) {
      let score = 0;
      for (const kw of keywords) {
        if (combined.includes(kw)) score += 1;
      }
      if (score > bestScore) {
        bestScore = score;
        bestCategory = cat;
      }
    }
    category = bestCategory;
  }

  const extractedPrompts = extractPromptsFromText(notes);
  if (extractedPrompts.length > 0 && !mergedTags.includes("prompt")) {
    mergedTags.push("prompt");
  }

  return {
    category,
    tags: mergedTags,
    extractedPrompts
  };
}

/**
 * Determine processing status and clearly separate deterministic vs AI-needed gaps.
 */
export function evaluateProcessingStatus({ platformInfo, metadata, notes = "", extractedPrompts = [], extractedContent = "" }) {
  const hasRichData = extractedPrompts.length > 0 || notes.trim().length > 20 || extractedContent.length >= 30;
  if (platformInfo.platform === "YouTube" && metadata?.title) {
    return {
      status: hasRichData ? "parsed" : "needs_ai",
      aiReason: hasRichData
        ? ""
        : "Title & thumbnail fetched automatically. Video transcript summary or hidden prompt extraction requires AI."
    };
  }
  if (platformInfo.platform === "Instagram" || platformInfo.platform === "LinkedIn") {
    if (hasRichData) {
      return { status: "parsed", aiReason: "" };
    }
    return {
      status: "needs_ai",
      aiReason: `${platformInfo.platform} blocks direct browser scraping. Use Voice Capture, paste the caption, or use an optional AI connector later.`
    };
  }
  const hasAnyContent = notes.trim().length > 0 || extractedContent.length >= 30 || extractedPrompts.length > 0;
  return {
    status: hasAnyContent ? "parsed" : "saved",
    aiReason: hasAnyContent
      ? ""
      : "Link saved with automatic domain & category detection. Full-page semantic summarization requires AI."
  };
}

/**
 * Build a deterministic, ready-to-use text prompt from a captured voice transcript.
 */
export function buildPromptFromTranscript(transcript = "", mode = "direct", platform = "clip") {
  const clean = transcript.replace(/\s+/g, " ").trim();
  if (!clean) return "";
  if (mode === "notes_only") return clean;
  if (mode === "actionable") {
    return `Prompt: Based on this ${platform} clip, create a clear step-by-step actionable guide and reusable template from these spoken ideas: "${clean}"`;
  }
  if (mode === "content") {
    return `Prompt: Act as a content strategist. Turn these spoken ideas from ${platform} into 3 strong hooks and a structured post: "${clean}"`;
  }
  // direct mode
  return `Prompt: ${clean}`;
}

/**
 * Parse Jina Reader Markdown response into clean title, readable content snippet, and full body.
 */
export function parseReaderMarkdown(rawMarkdown = "") {
  if (!rawMarkdown || rawMarkdown.length < 40) return null;

  const titleMatch = rawMarkdown.match(/^Title:\s*(.+)$/m);
  const title = titleMatch ? titleMatch[1].trim() : "";

  const contentIdx = rawMarkdown.indexOf("Markdown Content:");
  const body = contentIdx >= 0
    ? rawMarkdown.slice(contentIdx + "Markdown Content:".length).trim()
    : rawMarkdown.trim();

  // Strip login/captcha walls that carry no real content
  if (/log in to instagram|sign in to linkedin|verify you are human|enable javascript to run/i.test(body.slice(0, 400))) {
    return null;
  }

  // Extract clean readable paragraphs (skip nav links, images, and boilerplate lines)
  const lines = body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => {
      if (!l || l.length < 25) return false;
      if (/^(!?\[|\*|\-|#|>|http)/i.test(l) && l.length < 60) return false;
      return true;
    })
    .map((l) =>
      l
        .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
        .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
        .replace(/[*_`#>]+/g, "")
        .replace(/\s+/g, " ")
        .trim()
    )
    .filter((l) => l.length >= 25);

  const snippet = lines.slice(0, 4).join(" ").slice(0, 560).trim();
  return {
    title,
    body,
    snippet: snippet ? (snippet.length >= 555 ? snippet + "..." : snippet) : ""
  };
}

/**
 * Fetch free webpage / video page content via keyless Jina Reader (https://r.jina.ai/<url>).
 * Gracefully returns null on timeout, rate-limit, or login-walled sites.
 */
export async function fetchWebContent(urlStr, platformInfo) {
  // Skip known hard login-walled platforms unless user explicitly retries
  if (platformInfo.platform === "Instagram") {
    return null;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetch(`https://r.jina.ai/${urlStr}`, {
      headers: { "Accept": "text/plain" },
      signal: controller.signal
    });
    if (!res.ok) return null;
    const text = await res.text();
    return parseReaderMarkdown(text);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Generate a ready-to-use prompt when a website or video URL has extracted title/content
 * but no explicit "Prompt:" block was written on the page.
 */
export function synthesizePromptFromContent({ title, url, platform, extractedContent, author = "" }) {
  if (!title && !extractedContent) return "";
  if (extractedContent && extractedContent.length >= 30) {
    return `Analyze the key ideas from "${title}" (${platform}) and turn them into a practical step-by-step checklist and reusable template based on this excerpt: "${extractedContent.slice(0, 320)}"`;
  }
  if (platform === "YouTube" && title) {
    const by = author ? ` by ${author}` : "";
    return `Create a structured summary, key actionable takeaways, and reusable workflow prompt inspired by the YouTube video "${title}"${by} (${url}).`;
  }
  return "";
}
