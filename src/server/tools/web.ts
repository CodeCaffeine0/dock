import { load } from "cheerio";
import type { ToolDefinition } from "./types.js";
import { ToolError, argNumber, argString } from "./types.js";
import { oneLine, truncate } from "../util.js";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 dock/0.1";

function cleanText(text: string): string {
  return text
    .replace(/\r/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function htmlToText(html: string, baseUrl: string): { title: string; text: string } {
  const $ = load(html);
  const title = cleanText($("title").first().text());
  $("script, style, noscript, svg, iframe, canvas, template, form, nav, footer").remove();
  $("br").replaceWith("\n");
  $("p, div, section, article, header, h1, h2, h3, h4, h5, h6, li, tr, pre, blockquote").each((_, el) => {
    $(el).append("\n");
  });
  $("h1, h2, h3").each((_, el) => {
    const text = cleanText($(el).text());
    if (text) $(el).prepend(`\n\n## ${text}\n`);
  });
  let text = cleanText($("body").text());
  const links: string[] = [];
  $("a[href]").each((_, el) => {
    if (links.length >= 30) return;
    const label = cleanText($(el).text());
    const href = $(el).attr("href");
    if (!label || !href || href.startsWith("#") || href.startsWith("javascript:")) return;
    try {
      const abs = new URL(href, baseUrl).toString();
      if (!/^https?:/i.test(abs)) return;
      if (links.includes(`${label} — ${abs}`)) return;
      links.push(`${label} — ${abs}`);
    } catch {}
  });
  if (links.length) text += `\n\nLinks:\n${links.map((l) => `- ${l}`).join("\n")}`;
  return { title, text };
}

async function fetchWithTimeout(url: string, signal: AbortSignal, init: RequestInit = {}): Promise<Response> {
  const combined = AbortSignal.any([signal, AbortSignal.timeout(25_000)]);
  return fetch(url, {
    ...init,
    redirect: "follow",
    signal: combined,
    headers: {
      "user-agent": UA,
      accept: "text/html,application/xhtml+xml,application/json;q=0.9,text/plain;q=0.8,*/*;q=0.5",
      "accept-language": "en-US,en;q=0.9",
      ...(init.headers as Record<string, string> | undefined),
    },
  });
}

const webFetch: ToolDefinition = {
  name: "web_fetch",
  description:
    "Fetch a URL and return readable text. Handles HTML, plain text and JSON. Use it to read docs, issues, or any page the user links.",
  risk: "low",
  parameters: {
    type: "object",
    properties: {
      url: { type: "string", description: "Absolute http(s) URL." },
      max_chars: { type: "number", description: "Max characters to return (default 16000, max 60000)." },
    },
    required: ["url"],
  },
  async run(args, ctx) {
    const input = argString(args, "url", { required: true }).trim();
    let url: URL;
    try {
      url = new URL(input);
    } catch {
      throw new ToolError("That is not a valid URL.");
    }
    if (!/^https?:$/.test(url.protocol)) throw new ToolError("Only http and https URLs are supported.");
    const maxChars = Math.min(60_000, Math.max(1000, Math.floor(argNumber(args, "max_chars", { default: 16_000 }))));
    let res: Response;
    try {
      res = await fetchWithTimeout(url.toString(), ctx.signal);
    } catch (err) {
      throw new ToolError(`Could not fetch ${url.hostname}: ${(err as Error).message}`);
    }
    if (!res.ok) throw new ToolError(`HTTP ${res.status} ${res.statusText} for ${url.toString()}`);
    const type = (res.headers.get("content-type") || "").toLowerCase();
    const raw = await res.text();
    let title = "";
    let text = raw;
    if (type.includes("json")) {
      try {
        text = JSON.stringify(JSON.parse(raw), null, 2);
      } catch {}
    } else if (type.includes("html") || type.includes("xml") || /^\s*<(!doctype|html)/i.test(raw)) {
      const parsed = htmlToText(raw, url.toString());
      title = parsed.title;
      text = parsed.text;
    }
    text = cleanText(text);
    if (!text) text = "(the page returned no readable text)";
    const truncated = text.length > maxChars;
    return {
      content: `URL: ${url.toString()}${title ? `\nTitle: ${title}` : ""}\n\n${truncate(text, maxChars)}`,
      summary: `${url.hostname} · ${Math.min(text.length, maxChars).toLocaleString()} chars`,
      truncated,
    };
  },
};

const webSearch: ToolDefinition = {
  name: "web_search",
  description: "Search the web with DuckDuckGo and return titles, URLs and snippets. Use web_fetch to read a result.",
  risk: "low",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "Search query." },
      count: { type: "number", description: "Number of results (default 8, max 15)." },
    },
    required: ["query"],
  },
  async run(args, ctx) {
    const query = argString(args, "query", { required: true }).trim();
    if (!query) throw new ToolError("Search query is empty.");
    const count = Math.min(15, Math.max(1, Math.floor(argNumber(args, "count", { default: 8 }))));
    let res: Response;
    try {
      res = await fetchWithTimeout(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, ctx.signal);
    } catch (err) {
      throw new ToolError(`Search failed: ${(err as Error).message}`);
    }
    if (!res.ok) throw new ToolError(`Search returned HTTP ${res.status}.`);
    const html = await res.text();
    const $ = load(html);
    const results: { title: string; url: string; snippet: string }[] = [];
    $(".result").each((_, el) => {
      if (results.length >= count) return;
      const link = $(el).find(".result__a").first();
      const title = cleanText(link.text());
      let href = link.attr("href") || "";
      try {
        const abs = new URL(href, "https://duckduckgo.com");
        const uddg = abs.searchParams.get("uddg");
        href = uddg ? decodeURIComponent(uddg) : abs.toString();
      } catch {}
      const snippet = cleanText($(el).find(".result__snippet").first().text());
      if (title && /^https?:/i.test(href)) results.push({ title, url: href, snippet });
    });
    if (!results.length) {
      return {
        content: `No results for "${query}". DuckDuckGo may be rate-limiting. Try a different query or fetch a known URL directly.`,
        summary: "No results",
      };
    }
    return {
      content: results
        .map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}${r.snippet ? `\n   ${oneLine(r.snippet, 300)}` : ""}`)
        .join("\n\n"),
      summary: `${results.length} results for "${oneLine(query, 40)}"`,
    };
  },
};

export const webTools: ToolDefinition[] = [webFetch, webSearch];
