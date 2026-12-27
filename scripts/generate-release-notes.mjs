#!/usr/bin/env node
/**
 * Deterministic release notes generator.
 *
 * Reads the structured commit log written by `git log` and the optional PR metadata written by the
 * release workflow's github-script step, and produces the full Markdown release notes in the same
 * layout as the LLM-polished version -- minus the written summary paragraph, which is left as a
 * placeholder for the model to fill (see prompts/release-notes.md). It is also the fallback used
 * verbatim when no model is available. Shared by every axnic repository through the central
 * release.prepare.yaml workflow.
 *
 * Three commit formats are understood (see parseSubject): gitsym (`type[scope]: Subject`),
 * Conventional Commits (`type(scope): Subject`) and gitmoji (`:code: (scope): Subject`); the
 * --commit-format option picks one, without it gitsym then Conventional Commits are read.
 *
 * Usage:
 *   node scripts/generate-release-notes.mjs \
 *     --version 0.13.1 \
 *     --commits-file git-commits.txt \
 *     --prs-file pr-data.json \
 *     --repo axnic/rtunk --prev-tag v0.13.0 \
 *     --output release-notes-draft.md \
 *     --context-output llm-context.md
 *
 * --prs-file, --repo and --prev-tag are optional; without them the PR links, the author handles
 * and the "Full Changelog" link are left out. --context-output additionally writes the commit and
 * PR details the release workflow hands to the model next to the draft.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const SUMMARY_PLACEHOLDER =
  "<!-- SUMMARY_PLACEHOLDER: Replace this comment with the summary and the sections of the notes (see prompts/release-notes.md). -->";

/** Commit-type symbol -> marker shown in the changelog. */
const PREFIXES = {
  "+": "✦", // add
  "!": "✔", // fix
  "~": "⇧", // improve
  "=": "↻", // refactor
  "^": "⚙", // bump
  "-": "✖", // remove
  ">": "➜", // move
  "<": "↩", // revert
  "@": "¶", // docs
  $: "⛨", // security
  "?": "⚗", // experiment
  "*": "✱", // wildcard
};

/**
 * Parses the git log output (records separated by 0x1E, fields by 0x1F) produced by
 * `git log --format="%H%x1f%s%x1f%b%x1f%an%x1f%ae%x1e"`.
 */
export function parseCommits(raw) {
  return raw
    .split("\x1e")
    .filter((r) => r.trim())
    .map((r) => {
      const [sha = "", subject = "", body = "", authorName = "", authorEmail = ""] = r.split("\x1f");
      return {
        sha: sha.trim(),
        subject: subject.trim(),
        body: body.trim(),
        authorName: authorName.trim(),
        authorEmail: authorEmail.trim(),
      };
    })
    .filter((c) => c.sha.length === 40);
}

/** Conventional Commits type -> the equivalent symbol type (unknown types fall back to `*`). */
const CONVENTIONAL_TYPES = {
  feat: "+",
  fix: "!",
  perf: "~",
  refactor: "=",
  style: "=",
  test: "=",
  ci: "=",
  chore: "=",
  build: "^",
  docs: "@",
  revert: "<",
  security: "$",
};

/** Gitmoji code (`:sparkles:`) -> symbol type, from the gitmoji lists of gitsym's data/symbols.json. */
const GITMOJI_TYPES = createRequire(import.meta.url)("./gitmoji-types.json");

/** The commit formats a repository can follow (the `commit-format` input of release.prepare). */
export const COMMIT_FORMATS = ["gitsym", "cc", "gitmoji"];

// gitsym: `type[scope]: Subject`, the scope is optional; `!` after the type marks a breaking change.
const GITSYM = /^([+\-~!=^><@$?*])(!?)(?:\[([^\]]+)\])?:\s*(.+?)(?:\s+\(#\d+\))?$/;
// Conventional Commits: `type(scope)!: Subject`.
const CC = /^([a-z]+)(?:\(([^()]+)\))?(!?):\s*(.+?)(?:\s+\(#\d+\))?$/;
// Gitmoji: `:code: (scope)!: Subject`, the scope is optional; `:boom:` is always breaking.
const GITMOJI = /^(:[a-z0-9_]+:)\s+(?:\(([^()]+)\))?(!?):\s*(.+?)(?:\s+\(#\d+\))?$/;

/**
 * Parses a commit subject and returns its symbol type. `format` is one of COMMIT_FORMATS; an empty
 * format reads gitsym, then Conventional Commits (what the repositories did before the format was
 * a setting):
 *   - gitsym: `type[scope]: Subject`, type being one symbol (`+`, `!`, ...) optionally followed by
 *     `!` for a breaking change (`+!`, `~!`, `-!`);
 *   - cc (Conventional Commits): `type(scope)!: Subject` (scope optional), mapped through
 *     CONVENTIONAL_TYPES;
 *   - gitmoji: `:code: (scope)!: Subject` (scope optional), mapped through the gitmoji lists of
 *     gitsym's vocabulary; `:boom:` is a breaking change.
 * The scope may list several comma-separated scopes. A trailing ` (#123)` (GitHub's merge-commit
 * suffix) is dropped, since the PR link is rendered separately. Returns null when the subject
 * does not follow the format.
 */
export function parseSubject(subject, format = "") {
  if (format && !COMMIT_FORMATS.includes(format)) throw new Error(`unknown commit format '${format}' (${COMMIT_FORMATS.join("|")})`);
  if (!format || format === "gitsym") {
    const m = subject.match(GITSYM);
    if (m) return { type: m[1], breaking: m[2] === "!", scope: m[3] ?? null, description: m[4] };
    if (format) return null;
  }
  if (!format || format === "cc") {
    const c = subject.match(CC);
    if (c) return { type: CONVENTIONAL_TYPES[c[1]] ?? "*", breaking: c[3] === "!", scope: c[2] ?? null, description: c[4] };
    if (format) return null;
  }
  if (format === "gitmoji") {
    const g = subject.match(GITMOJI);
    if (!g) return null;
    const boom = g[1] === ":boom:";
    return { type: boom ? "~" : (GITMOJI_TYPES[g[1]] ?? "*"), breaking: boom || g[3] === "!", scope: g[2] ?? null, description: g[4] };
  }
  return null;
}

/**
 * The subject that describes a commit: for a GitHub merge commit ("Merge pull request #N from ...")
 * that says nothing, the first line of its body, which holds the PR title.
 */
export function commitTitle(subject, body = "") {
  return /^Merge pull request #\d+ /.test(subject) && body.trim() ? body.trim().split("\n")[0].trim() : subject;
}

export function isBot(login) {
  return /\[bot\]$/i.test(login ?? "");
}

/** Builds one bullet of the Changelog section; the description is always a code span. */
export function buildChangeLine({ prefix, scope, description, breaking }, pr) {
  // A description holding backticks needs a double-backtick span, padded with a space (CommonMark
  // strips it) so a backtick at either end can't merge with the delimiter.
  const [open, close] = description.includes("`") ? ["`` ", " ``"] : ["`", "`"];
  const scopePart = scope ? ` ❲${scope}❳:` : "";
  const flag = breaking ? " ⚠ BREAKING" : "";
  const prPart = pr
    ? ` ([#${pr.number}](${pr.url})${pr.login && !isBot(pr.login) ? ` by [@${pr.login}](https://github.com/${pr.login})` : ""})`
    : "";
  return `- ${open}${prefix}${flag}${scopePart} ${description}${close}${prPart}`;
}

function buildContributorsSection(contributors) {
  const lines = contributors.map((c) => {
    const handle = c.login ? `[@${c.login}](https://github.com/${c.login})` : c.name;
    const prLinks = c.prs.map((p) => `[#${p.number}](${p.url})`).join(", ");
    return `- ${handle}${prLinks ? ` (${prLinks})` : ""}`;
  });
  return ["### ◈ Contributors", "", "Thanks to all the contributors to this release:", "", ...lines].join("\n");
}

/**
 * Generates the deterministic release notes.
 *
 * @param {string} version Version without the leading "v"
 * @param {ReturnType<typeof parseCommits>} commits
 * @param {Map<string, {number: number, url: string, login: string|null}>} prBySha
 * @param {{repo?: string, prevTag?: string}} [opts]
 */
export function generateReleaseNotes(version, commits, prBySha, opts = {}) {
  if (commits.length === 0) return `## What's new in v${version}\n\nNo changes recorded.\n`;

  const changeLines = commits.map((c) => {
    const pr = prBySha.get(c.sha) ?? null;
    const title = commitTitle(c.subject, c.body);
    const parsed = parseSubject(title, opts.format);
    return buildChangeLine(
      parsed
        ? { prefix: PREFIXES[parsed.type], ...parsed }
        : { prefix: PREFIXES["*"], scope: null, description: title, breaking: false },
      pr,
    );
  });

  // Contributors, keyed by GitHub login when known, else by git author name. Bots are not listed.
  const contribMap = new Map();
  for (const c of commits) {
    const pr = prBySha.get(c.sha) ?? null;
    if (isBot(pr?.login)) continue;
    const key = pr?.login ?? c.authorName;
    if (!contribMap.has(key)) contribMap.set(key, { login: pr?.login ?? null, name: c.authorName, prs: [] });
    const entry = contribMap.get(key);
    if (pr && !entry.prs.some((p) => p.number === pr.number)) entry.prs.push({ number: pr.number, url: pr.url });
  }

  const parts = {
    version,
    summary: SUMMARY_PLACEHOLDER,
    changelog: ["<details>", "<summary><h3>Changelog</h3></summary>", "", ...changeLines, "", "</details>"].join("\n"),
    contributors: contribMap.size > 0 ? buildContributorsSection([...contribMap.values()]) : "",
    compare:
      opts.repo && opts.prevTag
        ? `**Full Changelog**: https://github.com/${opts.repo}/compare/${opts.prevTag}...v${version}`
        : "",
  };
  return renderTemplate(opts.template ?? DEFAULT_TEMPLATE, parts);
}

/**
 * The layout of the release notes. A repository replaces it with its own file (the `template-file`
 * of release.prepare): the placeholders are `{{version}}`, `{{summary}}` (the text of the model: summary, callouts and sections),
 * `{{changelog}}` (the collapsed list of the commits), `{{contributors}}` and `{{compare}}` (the
 * Full Changelog link). A section with no content (no
 * contributors, no previous tag) is dropped with the blank line that follows it.
 */
export const DEFAULT_TEMPLATE = `## What's new in v{{version}}

{{summary}}

{{changelog}}

{{contributors}}

{{compare}}
`;

const PLACEHOLDERS = ["version", "summary", "changelog", "contributors", "compare"];

/** Fills a template. An unknown `{{name}}` is an error: a typo must not reach a release. */
export function renderTemplate(template, parts) {
  for (const [, name] of template.matchAll(/\{\{(\w+)\}\}/g)) {
    if (!PLACEHOLDERS.includes(name)) throw new Error(`unknown placeholder {{${name}}} in the template (${PLACEHOLDERS.join(", ")})`);
  }
  const out = template
    .replace(/^\{\{(\w+)\}\}\n(?:\n)?/gm, (m, name) => (parts[name] ? `${parts[name]}\n${m.endsWith("\n\n") ? "\n" : ""}` : ""))
    .replace(/\{\{(\w+)\}\}/g, (_, name) => parts[name]);
  return out.replace(/\n{3,}/g, "\n\n").replace(/\n*$/, "\n");
}

/**
 * Renders the commit log, with the pull request that introduced each commit, as the plain-text
 * context handed to the model. Bodies are truncated: the model only needs the gist.
 */
export function buildLlmContext(commits, prBySha) {
  const clip = (text, max) => (text.length > max ? `${text.slice(0, max)}...` : text);
  return commits
    .map((c) => {
      const pr = prBySha.get(c.sha);
      return [
        `commit: ${c.sha.slice(0, 7)} ${c.subject}`,
        c.body && `body: ${clip(c.body, 600)}`,
        `author: ${pr?.login ? `@${pr.login}` : c.authorName}`,
        pr ? `pr: #${pr.number} ${pr.url}` : "pr: (none)",
        pr?.title && `pr title: ${pr.title}`,
        pr?.body && `pr description: ${clip(pr.body, 1200)}`,
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n---\n");
}

// ── CLI (only when executed directly, not when imported by the tests) ───────────────────────────

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values: args } = parseArgs({
    options: {
      version: { type: "string" },
      "commits-file": { type: "string" },
      "prs-file": { type: "string" },
      repo: { type: "string" },
      "prev-tag": { type: "string" },
      output: { type: "string" },
      "context-output": { type: "string" },
      "commit-format": { type: "string", default: "" },
      template: { type: "string" },
    },
  });
  if (!args.version || !args["commits-file"] || !args.output) {
    console.error(
      "Usage: node generate-release-notes.mjs --version <v> --commits-file <path> --output <path> [--prs-file <path>] [--repo <owner/repo> --prev-tag <tag>] [--commit-format gitsym|cc|gitmoji] [--template <path>]",
    );
    process.exit(1);
  }

  const commits = parseCommits(readFileSync(args["commits-file"], "utf8"));
  const prBySha = new Map();
  if (args["prs-file"]) {
    try {
      for (const [sha, pr] of Object.entries(JSON.parse(readFileSync(args["prs-file"], "utf8")))) {
        if (pr) prBySha.set(sha, pr);
      }
    } catch {
      // PR data is best-effort: a missing or unparsable file only drops the PR links.
    }
  }

  writeFileSync(
    args.output,
    generateReleaseNotes(args.version, commits, prBySha, {
      repo: args.repo,
      prevTag: args["prev-tag"],
      format: args["commit-format"],
      template: args.template ? readFileSync(args.template, "utf8") : undefined,
    }),
  );
  if (args["context-output"]) writeFileSync(args["context-output"], buildLlmContext(commits, prBySha));
  console.log(`Deterministic release notes written to ${args.output} (${commits.length} commit(s))`);
}
