// @vitest-environment node
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const PROJECT = process.cwd();
const SECTIONS = [
  "ds-principles",
  "ds-foundations",
  "ds-tokens",
  "ds-components",
  "ds-patterns",
  "ds-content",
  "ds-accessibility",
  "ds-governance",
];
const FULL_PAGE = `${SECTIONS.map((id) => `<section id="${id}" />`).join("\n")}\n<Box />\n<Stack />\n`;

const roots: string[] = [];

function project(pageFiles: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "ds-page-"));
  roots.push(root);
  const write = (path: string, content: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  for (const file of ["scripts/check-ds-page.ts", "src/components/ui/manifest.ts"]) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    copyFileSync(resolve(PROJECT, file), join(root, file));
  }
  write(
    "src/components/ui/manifest.config.ts",
    [
      'import type { DsPresetName, DsPresetOverride, DsRule } from "./manifest";',
      'export const ENABLED_RULES: DsPresetName[] = ["raw-div"];',
      "export const PRESET_OVERRIDES: Partial<Record<DsPresetName, DsPresetOverride>> = {};",
      "export const CUSTOM_RULES: DsRule[] = [];",
      "",
    ].join("\n"),
  );
  for (const [path, content] of Object.entries(pageFiles)) write(path, content);
  return root;
}

function check(root: string, env: Record<string, string> = {}) {
  const baseEnv = { ...process.env };
  delete baseEnv.DS_PAGE_DIR;
  const result = spawnSync("bun", ["scripts/check-ds-page.ts"], {
    cwd: root,
    env: { ...baseEnv, ...env },
    encoding: "utf8",
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("check-ds-page locates the catalogue page", () => {
  it("accepts src/app/design-system/page.tsx with no override", () => {
    const root = project({ "src/app/design-system/page.tsx": FULL_PAGE });
    expect(check(root).status).toBe(0);
  });

  it("accepts an index.tsx in a folder named by DS_PAGE_DIR", () => {
    const root = project({ "client/src/pages/design-system/index.tsx": FULL_PAGE });
    const result = check(root, { DS_PAGE_DIR: "client/src/pages/design-system" });
    expect(result.status, result.output).toBe(0);
  });

  it("accepts a page.tsx in a folder named by DS_PAGE_DIR", () => {
    const root = project({ "client/src/pages/design-system/page.tsx": FULL_PAGE });
    expect(check(root, { DS_PAGE_DIR: "client/src/pages/design-system" }).status).toBe(0);
  });

  it("reports a missing component from the overridden folder", () => {
    const root = project({
      "client/src/pages/design-system/index.tsx": FULL_PAGE.replace("<Box />", ""),
    });
    const result = check(root, { DS_PAGE_DIR: "client/src/pages/design-system" });
    expect(result.status).toBe(1);
    expect(result.output).toContain("Box");
    expect(result.output).toContain("client/src/pages/design-system");
  });

  it("fails when the overridden folder has no page.tsx or index.tsx", () => {
    const root = project({ "client/src/pages/design-system/notes.tsx": FULL_PAGE });
    const result = check(root, { DS_PAGE_DIR: "client/src/pages/design-system" });
    expect(result.status).toBe(1);
    expect(result.output).toContain("DS_PAGE_DIR");
  });

  it("does not look in client/src/pages without the override", () => {
    const root = project({ "client/src/pages/design-system/index.tsx": FULL_PAGE });
    expect(check(root).status).toBe(1);
  });
});
