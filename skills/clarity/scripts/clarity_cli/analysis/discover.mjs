/**
 * Deterministic repository discovery for `clarity init`.
 * Enumerates every package, source module, doc header, TS alias, and verify script
 * so init never misses smaller packages or wastes turns reading dozens of files.
 */

import fs from "node:fs";
import path from "node:path";
import { analyzeFile, parseComposerAliases, parseTsconfigAliases, SKIP_DIRS } from "./analyzers.mjs";
import { normalizeRelPath } from "../core/config.mjs";
import { walkRepoFiles } from "./files.mjs";

const ROOT_DOCS = ["AGENTS.md", "ARCHITECTURE.md", "CONTRIBUTING.md", "README.md", "Makefile"];

function readDocHeader(absFile) {
  if (!fs.existsSync(absFile) || !fs.statSync(absFile).isFile()) return "";
  const lines = fs.readFileSync(absFile, "utf8").split(/\r?\n/).slice(0, 25);
  const collected = [];
  let inBlock = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      if (collected.length > 0) break;
      continue;
    }
    if (line.startsWith("//!") || line.startsWith("///")) {
      collected.push(line.replace(/^\/\/[!\/]\s?/, ""));
    } else if (line.startsWith("//") && collected.length < 3) {
      collected.push(line.replace(/^\/\/\s?/, ""));
    } else if (line.startsWith("/**") || line.startsWith("/*")) {
      inBlock = !line.includes("*/");
      const cleaned = line.replace(/^\/\*+\s?/, "").replace(/\*\/\s*$/, "").trim();
      if (cleaned) collected.push(cleaned);
    } else if (inBlock) {
      if (line.includes("*/")) inBlock = false;
      const cleaned = line.replace(/^\*\s?/, "").replace(/\*\/\s*$/, "").trim();
      if (cleaned) collected.push(cleaned);
    } else if (line.startsWith('"""') || line.startsWith("'''")) {
      const cleaned = line.replace(/^("""|''')/, "").replace(/("""|''')$/, "").trim();
      if (cleaned) collected.push(cleaned);
    } else if (line.startsWith("#") && !line.startsWith("#!")) {
      collected.push(line.replace(/^#\s?/, ""));
    } else {
      break;
    }
    if (collected.length >= 3) break;
  }
  return collected.join(" ").slice(0, 220);
}

function findManifests(repoRoot) {
  const packages = [];
  const tsconfigAliases = [];
  const verifyCommands = new Set();

  function walk(absDir, depth) {
    if (depth > 4) return;
    let entries;
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    const relDir = normalizeRelPath(path.relative(repoRoot, absDir));

    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith(".")) continue;
        walk(path.join(absDir, entry.name), depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      const absFile = path.join(absDir, entry.name);
      const relFile = relDir ? `${relDir}/${entry.name}` : entry.name;

      if (entry.name === "Cargo.toml") {
        const text = fs.readFileSync(absFile, "utf8");
        const isWorkspace = /^\s*\[workspace\]/m.test(text);
        const nameMatch = text.match(/^\s*\[package\][\s\S]*?^\s*name\s*=\s*"([^"]+)"/m);
        packages.push({
          kind: "cargo",
          path: relDir || ".",
          manifest: relFile,
          name: nameMatch ? nameMatch[1] : path.basename(absDir),
          is_workspace: isWorkspace,
        });
        if (isWorkspace && relDir === "") {
          verifyCommands.add("cargo fmt --all -- --check");
          verifyCommands.add("cargo clippy --workspace --all-targets");
          verifyCommands.add("cargo test --workspace");
        } else if (!isWorkspace && relDir === "") {
          verifyCommands.add("cargo fmt -- --check");
          verifyCommands.add("cargo clippy --all-targets");
          verifyCommands.add("cargo test");
        }
      } else if (entry.name === "package.json") {
        try {
          const pkg = JSON.parse(fs.readFileSync(absFile, "utf8"));
          const scripts = pkg.scripts && typeof pkg.scripts === "object" ? Object.keys(pkg.scripts) : [];
          packages.push({
            kind: "node",
            path: relDir || ".",
            manifest: relFile,
            name: String(pkg.name || path.basename(absDir)),
            scripts,
          });
          const runner = fs.existsSync(path.join(absDir, "bun.lock")) || fs.existsSync(path.join(absDir, "bun.lockb"))
            ? "bun"
            : fs.existsSync(path.join(absDir, "pnpm-lock.yaml"))
              ? "pnpm"
              : "npm";
          const prefix = relDir ? `cd ${relDir} && ${runner} run` : `${runner} run`;
          for (const s of ["typecheck", "lint", "test"]) {
            if (scripts.includes(s)) verifyCommands.add(`${prefix} ${s}`);
          }
        } catch {
          // Ignore malformed package.json
        }
      } else if (entry.name === "Makefile" && relDir === "") {
        const text = fs.readFileSync(absFile, "utf8");
        for (const m of text.matchAll(/^((?:test|check|lint|verify|[A-Za-z0-9_-]+-check))\s*:/gm)) {
          verifyCommands.add(`make ${m[1]}`);
        }
      } else if (entry.name === "go.mod") {
        const text = fs.readFileSync(absFile, "utf8");
        const modMatch = text.match(/^\s*module\s+(\S+)/m);
        packages.push({
          kind: "go",
          path: relDir || ".",
          manifest: relFile,
          name: modMatch ? modMatch[1] : path.basename(absDir),
        });
        verifyCommands.add(relDir ? `cd ${relDir} && go test ./...` : "go test ./...");
      } else if (entry.name === "pyproject.toml") {
        packages.push({ kind: "python", path: relDir || ".", manifest: relFile, name: path.basename(absDir) });
        verifyCommands.add(relDir ? `cd ${relDir} && pytest` : "pytest");
      } else if (entry.name === "pom.xml") {
        const text = fs.readFileSync(absFile, "utf8");
        const artMatch = text.match(/<artifactId>([^<]+)<\/artifactId>/);
        packages.push({
          kind: "maven",
          path: relDir || ".",
          manifest: relFile,
          name: artMatch ? artMatch[1].trim() : path.basename(absDir),
        });
        verifyCommands.add(relDir ? `cd ${relDir} && mvn test` : "mvn test");
      } else if (entry.name === "build.gradle" || entry.name === "build.gradle.kts") {
        packages.push({ kind: "gradle", path: relDir || ".", manifest: relFile, name: path.basename(absDir) });
        const gradleCmd = fs.existsSync(path.join(absDir, "gradlew")) ? "./gradlew test" : "gradle test";
        verifyCommands.add(relDir ? `cd ${relDir} && ${gradleCmd}` : gradleCmd);
      } else if (entry.name.endsWith(".csproj")) {
        packages.push({
          kind: "dotnet",
          path: relDir || ".",
          manifest: relFile,
          name: entry.name.replace(/\.csproj$/, ""),
        });
        verifyCommands.add(relDir ? `cd ${relDir} && dotnet test` : "dotnet test");
      } else if (entry.name === "CMakeLists.txt") {
        const text = fs.readFileSync(absFile, "utf8");
        const projMatch = text.match(/project\s*\(\s*([A-Za-z0-9_.-]+)/i);
        packages.push({
          kind: "cmake",
          path: relDir || ".",
          manifest: relFile,
          name: projMatch ? projMatch[1] : path.basename(absDir),
        });
        verifyCommands.add(relDir ? `cd ${relDir} && ctest --test-dir build --output-on-failure` : "ctest --test-dir build --output-on-failure");
      } else if (entry.name === "Gemfile") {
        packages.push({ kind: "ruby", path: relDir || ".", manifest: relFile, name: path.basename(absDir) });
        const rbCmd = fs.existsSync(path.join(absDir, "spec")) ? "bundle exec rspec" : "bundle exec rake test";
        verifyCommands.add(relDir ? `cd ${relDir} && ${rbCmd}` : rbCmd);
      } else if (entry.name === "composer.json") {
        try {
          const pkg = JSON.parse(fs.readFileSync(absFile, "utf8"));
          packages.push({
            kind: "php",
            path: relDir || ".",
            manifest: relFile,
            name: String(pkg.name || path.basename(absDir)),
          });
          const phpCmd = pkg.scripts?.test ? "composer test" : "vendor/bin/phpunit";
          verifyCommands.add(relDir ? `cd ${relDir} && ${phpCmd}` : phpCmd);
          for (const a of parseComposerAliases(absFile, relFile, relDir)) {
            tsconfigAliases.push({ manifest: a.manifest, prefix: a.prefix, target: a.target });
          }
        } catch {
          // Ignore malformed composer.json
        }
      } else if (entry.name === "Package.swift") {
        const text = fs.readFileSync(absFile, "utf8");
        const nameMatch = text.match(/name\s*:\s*"([^"]+)"/);
        packages.push({
          kind: "swift",
          path: relDir || ".",
          manifest: relFile,
          name: nameMatch ? nameMatch[1] : path.basename(absDir),
        });
        verifyCommands.add(relDir ? `cd ${relDir} && swift test` : "swift test");
      } else if (entry.name === "build.zig") {
        packages.push({ kind: "zig", path: relDir || ".", manifest: relFile, name: path.basename(absDir) });
        verifyCommands.add(relDir ? `cd ${relDir} && zig build test` : "zig build test");
      } else if (entry.name === "tsconfig.json") {
        for (const a of parseTsconfigAliases(absFile, relFile, relDir)) {
          tsconfigAliases.push({ manifest: a.manifest, prefix: a.prefix, target: a.target });
        }
      }
    }
  }

  walk(repoRoot, 0);
  return { packages, tsconfigAliases, verifyCommands: [...verifyCommands] };
}

function moduleBucketFor(relPath) {
  const parts = relPath.split("/");
  // Handle JVM source roots (e.g. src/main/java/com/acme/billing/Foo.java -> src/main/java/com/acme/billing)
  const jvmMatch = relPath.match(/^((?:.*\/)?src\/(?:main|commonMain)\/(?:java|kotlin))\/(.+)$/);
  if (jvmMatch) {
    const root = jvmMatch[1];
    const subParts = jvmMatch[2].split("/");
    const dirParts = subParts.slice(0, -1);
    if (dirParts.length >= 3) return `${root}/${dirParts.slice(0, 3).join("/")}`;
    if (dirParts.length > 0) return `${root}/${dirParts.join("/")}`;
    return root;
  }
  const srcIdx = parts.indexOf("src");
  if (srcIdx !== -1 && srcIdx + 1 < parts.length) {
    if (srcIdx + 2 < parts.length) {
      return parts.slice(0, srcIdx + 2).join("/");
    }
    return parts.slice(0, srcIdx + 1).join("/");
  }
  if (parts.length >= 2) return parts.slice(0, 2).join("/");
  return parts[0];
}

export function runDiscover(cfg) {
  const rootDocs = ROOT_DOCS.filter((d) => fs.existsSync(path.join(cfg.repoRoot, d)));
  const { packages, tsconfigAliases, verifyCommands } = findManifests(cfg.repoRoot);
  const allFiles = walkRepoFiles(cfg);

  const buckets = new Map();
  const entrypoints = [];

  for (const rel of allFiles) {
    const analysis = analyzeFile(cfg.repoRoot, rel);
    if (!analysis || analysis.isTestFile || analysis.language === "cargo") continue;

    const base = path.posix.basename(rel);
    if (
      base === "main.rs" ||
      base === "main.go" ||
      base === "main.tsx" ||
      base === "main.c" ||
      base === "main.cc" ||
      base === "main.cpp" ||
      base === "main.zig" ||
      base === "main.swift" ||
      base === "Program.cs" ||
      base === "Main.java" ||
      base === "Application.java" ||
      base === "Main.kt" ||
      rel.includes("/src/bin/") ||
      rel.startsWith("cmd/")
    ) {
      entrypoints.push({ file: rel, non_test_loc: analysis.nonTestLoc });
    }

    const bucketKey = moduleBucketFor(rel);
    let bucket = buckets.get(bucketKey);
    if (!bucket) {
      bucket = { path: bucketKey, files: 0, non_test_loc: 0, languages: new Set(), doc_header: "" };
      buckets.set(bucketKey, bucket);
    }
    bucket.files += 1;
    bucket.non_test_loc += analysis.nonTestLoc;
    bucket.languages.add(analysis.language);

    if (
      !bucket.doc_header &&
      (base === "mod.rs" ||
        base === "lib.rs" ||
        base === "index.ts" ||
        base === "index.tsx" ||
        base === "index.js" ||
        base === "index.mjs" ||
        base === "__init__.py" ||
        base === "doc.go" ||
        base === "package-info.java" ||
        base === "root.zig" ||
        base === "lib.zig" ||
        base === "index.php")
    ) {
      const dirOfFile = path.posix.dirname(rel);
      if (dirOfFile === bucketKey) {
        bucket.doc_header = readDocHeader(path.join(cfg.repoRoot, rel));
      }
    }
  }

  const modules = [...buckets.values()]
    .map((b) => ({
      path: b.path,
      files: b.files,
      non_test_loc: b.non_test_loc,
      languages: [...b.languages].sort(),
      doc_header: b.doc_header,
    }))
    .sort((a, b) => a.path.localeCompare(b.path));

  return {
    repo_root: cfg.repoRoot,
    files_scanned: allFiles.length,
    docs: rootDocs,
    packages,
    tsconfig_aliases: tsconfigAliases,
    entrypoints: entrypoints.sort((a, b) => a.file.localeCompare(b.file)),
    suggested_verify_commands: verifyCommands,
    modules,
  };
}
