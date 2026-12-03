import { useEffect, useMemo, useRef } from "react";
import { marked } from "marked";
import DOMPurify from "dompurify";
import hljs from "highlight.js/lib/common";
import { cx } from "../lib";

marked.setOptions({ gfm: true, breaks: true });

export function Markdown({ content, className }: { content: string; className?: string }) {
  const html = useMemo(
    () =>
      DOMPurify.sanitize(marked.parse(content) as string, {
        ADD_ATTR: ["target", "rel"],
      }),
    [content],
  );
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    root.querySelectorAll<HTMLElement>("pre code").forEach((code) => {
      if (!code.dataset.highlighted) {
        try {
          hljs.highlightElement(code);
        } catch {}
      }
    });
    root.querySelectorAll<HTMLAnchorElement>("a[href]").forEach((anchor) => {
      anchor.target = "_blank";
      anchor.rel = "noreferrer noopener";
    });
    root.querySelectorAll<HTMLPreElement>("pre").forEach((pre) => {
      if (pre.parentElement?.classList.contains("code-wrap")) return;
      const wrap = document.createElement("div");
      wrap.className = "code-wrap";
      pre.parentNode?.insertBefore(wrap, pre);
      wrap.appendChild(pre);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "code-copy";
      button.textContent = "Copy";
      button.addEventListener("click", () => {
        const text = pre.querySelector("code")?.textContent ?? "";
        navigator.clipboard
          .writeText(text)
          .then(() => {
            button.textContent = "Copied";
            setTimeout(() => (button.textContent = "Copy"), 1400);
          })
          .catch(() => {});
      });
      wrap.appendChild(button);
    });
  }, [html]);

  return <div ref={ref} className={cx("md", className)} dangerouslySetInnerHTML={{ __html: html }} />;
}
