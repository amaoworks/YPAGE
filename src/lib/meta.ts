import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { probe, readUpTo } from "@/lib/http/probe";

type Node = DefaultTreeAdapterTypes.Node;

export type PageMeta = {
  title: string;
  description: string;
};

function textContent(node: Node): string {
  if ("value" in node && typeof node.value === "string") return node.value;
  if ("childNodes" in node) return node.childNodes.map(textContent).join("");
  return "";
}

function normalizeText(value: string, maxLength: number): string {
  return value.replace(/\s+/g, " ").trim().slice(0, maxLength);
}

export function extractHtmlMeta(html: string): PageMeta {
  const doc = parse(html);
  let title = "";
  let ogTitle = "";
  let description = "";
  let ogDescription = "";

  function walk(node: Node) {
    if ("tagName" in node) {
      if (node.tagName === "title" && !title) {
        title = normalizeText(textContent(node), 120);
      } else if (node.tagName === "meta") {
        const name = node.attrs.find((attr) => attr.name === "name")?.value.toLowerCase();
        const prop = node.attrs.find((attr) => attr.name === "property")?.value.toLowerCase();
        const content = node.attrs.find((attr) => attr.name === "content")?.value;
        if (content) {
          if (prop === "og:title" && !ogTitle) ogTitle = normalizeText(content, 120);
          else if (name === "description" && !description) description = normalizeText(content, 500);
          else if (prop === "og:description" && !ogDescription) ogDescription = normalizeText(content, 500);
        }
      }
    }
    if ("childNodes" in node) {
      for (const child of node.childNodes) walk(child);
    }
  }

  walk(doc);
  return {
    title: ogTitle || title,
    description: description || ogDescription,
  };
}

export async function fetchPageMeta(rawUrl: string): Promise<PageMeta> {
  const signal = AbortSignal.timeout(4000);
  try {
    const { response, status } = await probe(rawUrl, "GET", signal);
    if (status < 200 || status >= 300 || !response.headers.get("content-type")?.toLowerCase().includes("text/html")) {
      void response.body?.cancel().catch(() => {});
      return { title: "", description: "" };
    }
    const html = await readUpTo(response, 96 * 1024, true);
    return extractHtmlMeta(html.toString("utf-8"));
  } catch {
    return { title: "", description: "" };
  }
}
