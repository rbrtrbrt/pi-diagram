import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { primeDisplay } from "@mcuste/pi-diagram-display";
import { png } from "../../../test/fixtures/png.mjs";
import { primeDiagramDescription, registerDiagramTools } from "../dist/tools.js";

// A runtime-selected host: unlike Pi, modern OMP has nodes, not an Image class.
const host = await mkdtemp(join(tmpdir(), "pi-diagram-modern-omp-"));
const ui = join(host, "node_modules/@oh-my-pi/pi-tui");
await mkdir(join(ui, "native"), { recursive: true });
await writeFile(join(host, "host.mjs"), "");
await writeFile(
  join(ui, "package.json"),
  JSON.stringify({
    name: "@oh-my-pi/pi-tui",
    type: "module",
    exports: { ".": "./index.js", "./native/blobs": "./native/blobs.js" },
  }),
);
await writeFile(
  join(ui, "index.js"),
  "export const jsx = (kind, props) => ({ kind, props });\nexport const nativeRendering = () => false;\n",
);
await writeFile(
  join(ui, "native/blobs.js"),
  [
    'import { createHash } from "node:crypto";',
    "export const blobs = new Map();",
    'export function registerBlob(bytes, mime) { const id = createHash("sha256").update(bytes).digest("hex"); blobs.set(id, { bytes, mime }); return id; }',
  ].join("\n"),
);
const entry = process.argv[1];
process.argv[1] = join(host, "host.mjs");
await primeDisplay();
process.argv[1] = entry;
await primeDiagramDescription();
const { blobs } = await import(pathToFileURL(join(ui, "native/blobs.js")).href);
after(() => rm(host, { recursive: true, force: true }));

let diagram;
registerDiagramTools(
  { registerTool: (tool) => (diagram = tool) },
  {
    renderer: {
      renderText: async () => ({ text: "┌───┐\n│ a │\n└───┘", version: "v0.8.1" }),
      renderSvg: async () => ({
        svg: '<svg xmlns="http://www.w3.org/2000/svg"/>',
        version: "v0.8.1",
      }),
    },
    rasterizer: {
      rasterize: async () => ({ png: png(), widthPx: 800, heightPx: 600, systemFonts: false }),
    },
  },
);
const theme = { fg: (_color, text) => text };
const source = "a -> b: request";

function draw(render) {
  return diagram.execute(
    "omp-test",
    { source, title: "Request path", render },
    undefined,
    undefined,
    {
      cwd: process.cwd(),
      mode: "tui",
      hasUI: true,
    },
  );
}

function nodes(root) {
  return [root, ...(root.props?.children ?? []).flatMap(nodes)];
}

function render(result, expanded = false) {
  const root = diagram.renderResult(result, { expanded, isPartial: false }, theme, { source });
  const all = nodes(root);
  return {
    images: all.filter((node) => node.kind === "image"),
    text: all.map((node) => node.props?.text ?? "").join("\n"),
    links: all.flatMap((node) => node.props?.spans ?? []),
  };
}

test("OMP's terminal backend shows a PNG by default without sending pixels to the model", async () => {
  const result = await draw("auto");
  const shown = render(result);
  assert.equal(shown.images.length, 1);
  const image = shown.images[0].props;
  assert.deepEqual(
    Buffer.from(blobs.get(image.blob).bytes),
    await readFile(result.details.image.path),
  );
  assert.equal(blobs.get(image.blob).mime, "image/png");
  assert.equal(image.w, 800);
  assert.equal(image.h, 600);
  assert.doesNotMatch(shown.text, /┌|a -> b/);
  assert.equal(shown.links[0].href, pathToFileURL(result.details.image.path).href);
  assert.match(result.content[0].text, /^Drew/);
  assert.doesNotMatch(result.content[0].text, /┌|a -> b|base64/);
});

test("expansion replaces the automatic image with source and diagnostics", async () => {
  const result = await draw("auto");
  const shown = render(result, true);
  assert.equal(shown.images.length, 0);
  assert.match(shown.text, /a -> b: request/);
  assert.match(shown.text, /shown as D2 source/);
  assert.equal(render(result).images.length, 1);
});

test("explicit Unicode and source selections never become images", async () => {
  for (const mode of ["unicode", "source"]) {
    const result = await draw(mode);
    for (const expanded of [false, true]) {
      const shown = render(result, expanded);
      assert.equal(shown.images.length, 0, `${mode}, expanded ${expanded}`);
      assert.match(shown.text, mode === "source" ? /a -> b: request/ : /┌/);
    }
  }
});

test("an explicit image remains visible when expanded", async () => {
  const shown = render(await draw("image"), true);
  assert.equal(shown.images.length, 1);
  assert.match(shown.text, /shown as an image/);
});

test("a missing or corrupt private PNG falls back to readable Unicode", async () => {
  for (const broken of ["missing", "corrupt", "wrong dimensions"]) {
    const result = await draw("image");
    const image = result.details.image;
    if (broken === "missing") await unlink(image.path);
    else if (broken === "corrupt") await writeFile(image.path, "not a PNG");
    else result.details.image = { ...image, widthPx: image.widthPx + 20 };
    const shown = render(result, true);
    assert.equal(shown.images.length, 0, broken);
    assert.match(shown.text, /┌/);
    assert.match(shown.text, /Inline diagram unavailable/);
    assert.match(shown.text, /shown as box drawing/);
  }
});

test("an image path outside the private store is never displayed or linked", async () => {
  const result = await draw("image");
  const outside = join(host, "outside.png");
  await writeFile(outside, png());
  result.details.image = { ...result.details.image, path: outside };
  const shown = render(result);
  assert.equal(shown.images.length, 0);
  assert.equal(shown.links.length, 0);
  assert.match(shown.text, /┌/);
});

test("repainting uses the registered PNG even after its temporary file is gone", async () => {
  const result = await draw("image");
  const before = render(result).images[0].props.blob;
  await unlink(result.details.image.path);
  assert.equal(render(result).images[0].props.blob, before);
});
