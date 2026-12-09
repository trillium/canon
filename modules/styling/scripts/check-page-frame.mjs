#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const argv = process.argv.slice(2);
const flagValues = (name) =>
  argv.flatMap((a, i) => (a === name && argv[i + 1] !== undefined ? [argv[i + 1]] : []));
const root = resolve(flagValues("--root")[0] ?? process.cwd());
const firstExisting = (candidates) =>
  candidates.map((p) => join(root, p)).find((p) => existsSync(p));

const layoutFlag = flagValues("--layout")[0];
const layoutPath = layoutFlag
  ? resolve(root, layoutFlag)
  : (firstExisting(["src/app/layout.tsx", "app/layout.tsx"]) ??
    firstExisting(["index.html", "client/index.html"]));
const spaLayout = layoutPath?.endsWith(".html") ?? false;
const cssFlag = flagValues("--css")[0];
const cssPath = cssFlag
  ? resolve(root, cssFlag)
  : firstExisting(
      spaLayout
        ? [
            "src/index.css",
            "src/globals.css",
            "src/styles/globals.css",
            "client/src/index.css",
            "client/src/globals.css",
          ]
        : ["src/app/globals.css", "app/globals.css"],
    );
const framePaths = flagValues("--frame").map((p) => resolve(root, p));

if (!layoutPath || !existsSync(layoutPath)) {
  console.error(
    "check-page-frame: no root layout (src/app/layout.tsx, app/layout.tsx or index.html; pass --layout <file> to point at it)",
  );
  process.exit(2);
}
for (const p of [...framePaths, ...(cssFlag ? [cssPath] : [])]) {
  if (!existsSync(p)) {
    console.error(`check-page-frame: file not found: ${p}`);
    process.exit(2);
  }
}

const layout = readFileSync(layoutPath, "utf-8");
const css = cssPath && existsSync(cssPath) ? readFileSync(cssPath, "utf-8") : "";
const problems = [];

const bodyMatch = layout.match(/<body\b([^>]*)>/);
const body = bodyMatch?.[1] ?? "";
const bodyRule = [...css.matchAll(/(?<![\w-])body\s*\{([^}]*)\}/g)].map((m) => m[1]).join(";");
const tokens = (s) => new Set(s.split(/[\s"'`{}(),]+/));
const bodyClasses = tokens(body);

if (bodyMatch === null) problems.push("root layout has no <body> element");

if (!bodyClasses.has("min-h-dvh") && !/min-height:\s*100dvh/.test(bodyRule)) {
  problems.push("<body> needs min-h-dvh (or min-height: 100dvh); 100vh alone overflows on phones");
}
const cssFlexCol =
  /display:\s*flex(?![\w-])/.test(bodyRule) && /flex-direction:\s*column/.test(bodyRule);
if (!(bodyClasses.has("flex") && bodyClasses.has("flex-col")) && !cssFlexCol) {
  problems.push("<body> needs flex and flex-col so the content area can take the spare space");
}
if (
  ["h-screen", "h-dvh", "h-svh", "h-lvh"].some((c) => bodyClasses.has(c)) ||
  /(?<![-\w])height:\s*100d?vh/.test(bodyRule)
) {
  problems.push(
    "<body> must use min-height, never height; a fixed height makes the page scroll inside itself",
  );
}
if (bodyClasses.has("min-h-screen") && !bodyClasses.has("min-h-dvh")) {
  problems.push("<body> uses min-h-screen (100vh); use min-h-dvh");
}

if (spaLayout) {
  const mountTag = layout.match(/<(?:div|main)\b[^>]*\bid=["'](?:root|app)["'][^>]*>/)?.[0];
  if (mountTag) {
    const mountId = mountTag.match(/\bid=["'](\w+)["']/)[1];
    const mountClasses = tokens(mountTag);
    const mountRule = [...css.matchAll(new RegExp(`(?<![\\w-])#${mountId}\\s*\\{([^}]*)\\}`, "g"))]
      .map((m) => m[1])
      .join(";");
    const growsInCss =
      /(?<![\w-])flex(?:-grow)?:\s*1/.test(mountRule) &&
      /display:\s*flex(?![\w-])/.test(mountRule) &&
      /flex-direction:\s*column/.test(mountRule);
    const growsInClasses =
      mountClasses.has("flex") && mountClasses.has("flex-1") && mountClasses.has("flex-col");
    if (!growsInClasses && !growsInCss) {
      problems.push(
        `#${mountId} (where the app renders) needs flex, flex-1 and flex-col (or the CSS equivalents); between <body> and the frame it otherwise stops the frame filling the screen`,
      );
    }
  }
}

const checkFooter = (source, label) => {
  const footerAt = source.search(/<footer\b/);
  if (footerAt < 0) return;
  const beforeFooter = source.slice(0, footerAt);
  const bodyAt = beforeFooter.search(/<body\b/);
  const frameStart = bodyAt >= 0 || label === "layout" ? bodyAt : 0;
  if (!tokens(beforeFooter.slice(frameStart)).has("flex-1")) {
    problems.push(
      `${label} holds a <footer> but no flex-1 element comes before it${label === "layout" ? " in <body>" : ""}`,
    );
  }
  const footerTag = source.slice(footerAt).match(/<footer\b[^>]*>/)?.[0] ?? "";
  const footerClasses = tokens(footerTag);
  if (footerClasses.has("fixed") || footerClasses.has("sticky")) {
    problems.push("<footer> must be a normal flex child, not fixed or sticky");
  }
};
checkFooter(layout, "layout");
for (const p of framePaths) checkFooter(readFileSync(p, "utf-8"), `frame ${p}`);

if (problems.length > 0) {
  for (const p of problems) console.error(`check-page-frame: ${p}`);
  console.error(`check-page-frame: ${problems.length} problem(s) in ${layoutPath}`);
  process.exit(1);
}
console.log("check-page-frame: ok");
