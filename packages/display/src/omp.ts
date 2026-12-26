import { pathToFileURL } from "node:url";
import { isRecord, isSessionArtifactPath } from "@mcuste/pi-diagram-core";
import type {
  DiagramDisplay,
  DiagramResult,
  DiagramResultView,
  DisplayTheme,
  RenderOptions,
} from "./contracts.js";
import {
  createOmpImage,
  fallbackState,
  ompNodeFactory,
  ResultComponent,
  renderCall,
} from "./shared.js";

interface OmpContext {
  readonly state: Record<string, unknown>;
}

export function isOmpRenderContext(rawContext: unknown): boolean {
  return isRecord(rawContext) && typeof rawContext.source === "string";
}

export const ompDisplay: DiagramDisplay<OmpContext> = {
  resolveContext(key) {
    return { state: fallbackState(key) };
  },

  renderCall,

  renderResult: renderOmpResult,
};

function renderOmpResult(
  view: DiagramResultView,
  options: RenderOptions,
  theme: DisplayTheme,
  context: OmpContext,
): DiagramResult {
  const jsx = ompNodeFactory();
  const showSource = view.requested === "auto" && options.expanded;
  const wantsImage = !showSource && (view.requested === "auto" || view.requested === "image");
  const picture =
    wantsImage && view.image !== undefined
      ? createOmpImage(view.image, view.title, context.state)
      : undefined;
  const displayedAs = showSource ? "source" : picture ? "image" : view.display.format;
  const content = showSource ? view.source : view.display.content;
  const url =
    view.image !== undefined && isSessionArtifactPath(view.image.path)
      ? pathToFileURL(view.image.path).href
      : undefined;
  const notes = [
    ...view.notes,
    ...(wantsImage && view.image !== undefined && picture === undefined
      ? ["Inline diagram unavailable; showing text instead."]
      : []),
    ...(options.expanded ? view.details(displayedAs) : []),
  ];
  if (jsx) {
    const children = [];
    if (view.title) children.push(jsx("text", { text: view.title }));
    children.push(picture ?? jsx("text", { text: content, wrap: "none" }));
    if (url) children.push(jsx("text", { spans: [{ t: url, href: url }], wrap: "char" }));
    for (const note of notes) children.push(jsx("text", { text: note, tone: "muted" }));
    return jsx("col", { children });
  }
  const container = new ResultComponent(theme);
  if (view.title) container.line(view.title);
  container.line(content);
  if (url) container.line(url);
  for (const note of notes) container.muted(note);
  return container;
}
