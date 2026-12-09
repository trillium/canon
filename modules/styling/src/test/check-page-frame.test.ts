// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const SCRIPT = resolve(process.cwd(), "scripts/check-page-frame.mjs");
const GOOD_BODY = '<body class="flex min-h-dvh flex-col">';
const NEXT_LAYOUT = `export default function L({ children }) {
  return (<html><body className="flex min-h-dvh flex-col">
    <div className="flex flex-1 flex-col">{children}</div>
    <footer>f</footer>
  </body></html>);
}`;
const html = (body: string) =>
  `<!doctype html><html><head></head>${body}<div id="root" class="flex flex-1 flex-col"></div></body></html>`;

const roots: string[] = [];

function project(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "page-frame-"));
  roots.push(root);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

function check(root: string, ...flags: string[]) {
  const result = spawnSync("node", [SCRIPT, "--root", root, ...flags], { encoding: "utf8" });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("check-page-frame on a Next.js root layout", () => {
  it("accepts a layout with the frame and a flex-1 area before the footer", () => {
    const root = project({ "src/app/layout.tsx": NEXT_LAYOUT });
    expect(check(root).status).toBe(0);
  });

  it("still rejects a body with a fixed height", () => {
    const root = project({
      "src/app/layout.tsx": NEXT_LAYOUT.replace("flex min-h-dvh", "flex h-screen min-h-dvh"),
    });
    const result = check(root);
    expect(result.status).toBe(1);
    expect(result.output).toContain("never height");
  });

  it("exits 2 with no layout anywhere", () => {
    expect(check(project({})).status).toBe(2);
  });
});

describe("check-page-frame on a Vite single-page app", () => {
  it("finds the <body> in index.html and global CSS in src/index.css", () => {
    const root = project({
      "index.html": html('<body class="flex flex-col">'),
      "src/index.css": "body { min-height: 100dvh; }",
    });
    expect(check(root).status).toBe(0);
  });

  it("finds client/index.html and client/src/index.css", () => {
    const root = project({
      "client/index.html": html("<body>"),
      "client/src/index.css":
        "body { min-height: 100vh; min-height: 100dvh; display: flex; flex-direction: column; }",
    });
    expect(check(root).status).toBe(0);
  });

  it("rejects an index.html body that lacks min-h-dvh", () => {
    const root = project({ "index.html": html('<body class="flex flex-col">') });
    const result = check(root);
    expect(result.status).toBe(1);
    expect(result.output).toContain("min-h-dvh");
  });

  it("reads global CSS from --css when it is not at a detected path", () => {
    const root = project({
      "index.html": html("<body>"),
      "client/src/theme/base.css":
        "body { min-height: 100dvh; display: flex; flex-direction: column; }",
    });
    expect(check(root).status).toBe(1);
    expect(check(root, "--css", "client/src/theme/base.css").status).toBe(0);
  });

  it("reads the body from --layout when index.html is elsewhere", () => {
    const root = project({ "web/app.html": html(GOOD_BODY) });
    expect(check(root, "--layout", "web/app.html").status).toBe(0);
  });

  it("checks the footer in an app-shell component given by --frame", () => {
    const shell = (footer: string) =>
      `export const AppShell = () => (<div className="flex flex-1 flex-col"><main className="flex-1" />${footer}</div>);`;
    const root = project({
      "index.html": html(GOOD_BODY),
      "src/AppShell.tsx": shell("<footer>f</footer>"),
      "src/BadShell.tsx": shell('<footer className="fixed bottom-0">f</footer>'),
      "src/NoGrowShell.tsx": "export const S = () => (<div><main /><footer>f</footer></div>);",
    });
    expect(check(root, "--frame", "src/AppShell.tsx").status).toBe(0);
    const fixed = check(root, "--frame", "src/BadShell.tsx");
    expect(fixed.status).toBe(1);
    expect(fixed.output).toContain("not fixed or sticky");
    const noGrow = check(root, "--frame", "src/NoGrowShell.tsx");
    expect(noGrow.status).toBe(1);
    expect(noGrow.output).toContain("no flex-1 element");
  });

  it("rejects a bare mount element that does not let the frame fill the screen", () => {
    const bare = `<!doctype html><html>${GOOD_BODY}<div id="root"></div></body></html>`;
    const root = project({ "index.html": bare });
    const result = check(root);
    expect(result.status).toBe(1);
    expect(result.output).toContain("#root");
  });

  it("accepts a mount element made a flex column by a #root CSS rule", () => {
    const bare = `<!doctype html><html>${GOOD_BODY}<div id="root"></div></body></html>`;
    const root = project({
      "index.html": bare,
      "src/index.css": "#root { flex: 1; display: flex; flex-direction: column; }",
    });
    expect(check(root).status).toBe(0);
  });

  it("exits 2 naming a --frame file that does not exist", () => {
    const root = project({ "index.html": html(GOOD_BODY) });
    const result = check(root, "--frame", "src/Missing.tsx");
    expect(result.status).toBe(2);
    expect(result.output).toContain("file not found");
    expect(result.output).toContain("Missing.tsx");
  });

  it("exits 2 naming a --css file that does not exist", () => {
    const root = project({ "index.html": html(GOOD_BODY) });
    const result = check(root, "--css", "src/missing.css");
    expect(result.status).toBe(2);
    expect(result.output).toContain("file not found");
    expect(result.output).toContain("missing.css");
  });
});
