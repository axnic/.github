// Run with `node --test scripts/` (or `mise run ci:scripts`); no dependency beyond Node.
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  SUMMARY_PLACEHOLDER,
  buildChangeLine,
  buildLlmContext,
  generateReleaseNotes,
  isBot,
  parseCommits,
  parseSubject,
} from "./generate-release-notes.mjs";

const sha = (n) => String(n).padStart(40, "0");
const commit = (n, subject, author = "Alexandre") => ({
  sha: sha(n),
  subject,
  body: "",
  authorName: author,
  authorEmail: "",
});

test("parseSubject reads symbol, breaking marker, scopes and drops the PR suffix", () => {
  assert.deepEqual(parseSubject("+[ci]: Add the thing"), {
    type: "+",
    breaking: false,
    scope: "ci",
    description: "Add the thing",
  });
  assert.deepEqual(parseSubject("-![config,cli]: Remove the flag (#12)"), {
    type: "-",
    breaking: true,
    scope: "config,cli",
    description: "Remove the flag",
  });
  assert.equal(parseSubject("Merge pull request #3 from x/y"), null);
});

test("parseSubject maps Conventional Commits onto the symbol types", () => {
  assert.deepEqual(parseSubject("feat(ci): Add the thing (#4)"), {
    type: "+",
    breaking: false,
    scope: "ci",
    description: "Add the thing",
  });
  assert.deepEqual(parseSubject("fix!: Drop the flag"), {
    type: "!",
    breaking: true,
    scope: null,
    description: "Drop the flag",
  });
  assert.equal(parseSubject("build(deps): Bump x").type, "^");
  assert.equal(parseSubject("wip(x): Unknown type").type, "*");
});

test("generateReleaseNotes reads a merge commit through its body (the PR title)", () => {
  const merge = (n, title) => ({ ...commit(n, `Merge pull request #${n} from axnic/branch`), body: `${title}\n\nmore` });
  const out = generateReleaseNotes(
    "1.0.0",
    [merge(5, "feat(provider): Add buckets"), merge(6, "Bump x from 1 to 2")],
    new Map([[sha(5), { number: 5, url: "https://x/pull/5", login: "alice" }]]),
  );
  assert.ok(out.includes("- `✦ ❲provider❳: Add buckets` ([#5](https://x/pull/5) by [@alice]"));
  assert.ok(out.includes("- `✱ Bump x from 1 to 2`"));
});

test("parseCommits splits records and fields and drops malformed records", () => {
  const raw = `${sha(1)}\x1f+[ci]: A\x1f\x1fAlexandre\x1fa@b.c\x1e${sha(2)}\x1f!\x1e` + `short\x1fx\x1e`;
  const commits = parseCommits(raw);
  assert.equal(commits.length, 2);
  assert.equal(commits[0].subject, "+[ci]: A");
  assert.equal(commits[0].authorEmail, "a@b.c");
});

test("buildChangeLine uses double backticks when the description has backticks", () => {
  const line = buildChangeLine(
    { prefix: "✔", scope: "cli", description: "Fix `rtunk init`", breaking: false },
    { number: 7, url: "https://x/pull/7", login: "alice" },
  );
  assert.equal(line, "- `` ✔ ❲cli❳: Fix `rtunk init` `` ([#7](https://x/pull/7) by [@alice](https://github.com/alice))");
});

test("generateReleaseNotes: sections, breaking flag, PR links, bots left out of contributors", () => {
  const commits = [
    commit(1, "+![cli]: Drop the old flag (#10)"),
    commit(2, "^[deps]: Bump github.com/x/y from 1 to 2", "Alexandre"),
    commit(3, "Merge branch 'main'"),
  ];
  const prs = new Map([
    [sha(1), { number: 10, url: "https://x/pull/10", login: "alice" }],
    [sha(2), { number: 11, url: "https://x/pull/11", login: "dependabot[bot]" }],
  ]);
  const out = generateReleaseNotes("0.13.1", commits, prs, { repo: "axnic/rtunk", prevTag: "v0.13.0" });

  assert.match(out, /^## What's new in v0\.13\.1/);
  assert.ok(out.includes(SUMMARY_PLACEHOLDER));
  assert.ok(out.includes("`✦ ⚠ BREAKING ❲cli❳: Drop the old flag` ([#10](https://x/pull/10) by [@alice]"));
  assert.ok(out.includes("`⚙ ❲deps❳: Bump github.com/x/y from 1 to 2` ([#11](https://x/pull/11))")); // no "by @bot" link
  assert.ok(out.includes("`✱ Merge branch 'main'`")); // non-conforming subject falls back to the wildcard marker
  assert.ok(out.includes("- [@alice](https://github.com/alice) ([#10](https://x/pull/10))"));
  assert.ok(!out.includes("dependabot[bot](")); // bots are not listed as contributors
  assert.ok(out.includes("compare/v0.13.0...v0.13.1"));
  assert.ok(isBot("dependabot[bot]") && !isBot("alice") && !isBot(null));
});

test("generateReleaseNotes with no commit says so", () => {
  assert.equal(generateReleaseNotes("1.0.0", [], new Map()), "## What's new in v1.0.0\n\nNo changes recorded.\n");
});

test("buildLlmContext joins commit and PR details and truncates long bodies", () => {
  const commits = [{ ...commit(1, "+[ci]: A"), body: "x".repeat(700) }, commit(2, "!?[bad]")];
  const prs = new Map([[sha(1), { number: 4, url: "https://x/pull/4", login: "bob", title: "Add A", body: "why" }]]);
  const out = buildLlmContext(commits, prs);
  assert.ok(out.includes("commit: 0000000 +[ci]: A"));
  assert.ok(out.includes(`body: ${"x".repeat(600)}...`));
  assert.ok(out.includes("author: @bob\npr: #4 https://x/pull/4\npr title: Add A\npr description: why"));
  assert.ok(out.includes("\n---\ncommit: 0000000 !?[bad]") && out.endsWith("pr: (none)"));
});

test("parseSubject with an explicit format reads only that format", () => {
  assert.equal(parseSubject("feat(ci): Add it", "gitsym"), null);
  assert.equal(parseSubject("+[ci]: Add it", "cc"), null);
  assert.equal(parseSubject(":sparkles: (ci): Add it", "cc"), null);
  assert.equal(parseSubject("+[ci]: Add it", "gitmoji"), null);
  assert.throws(() => parseSubject("+[ci]: Add it", "emoji"), /unknown commit format/);
});

test("parseSubject reads gitsym headers without a scope", () => {
  assert.deepEqual(parseSubject("+: Add the thing", "gitsym"), { type: "+", breaking: false, scope: null, description: "Add the thing" });
  assert.deepEqual(parseSubject("~!: Change the default"), { type: "~", breaking: true, scope: null, description: "Change the default" });
  assert.deepEqual(parseSubject("![auth]: Handle expired tokens", "gitsym"), { type: "!", breaking: false, scope: "auth", description: "Handle expired tokens" });
});

test("parseSubject maps gitmoji codes onto the symbol types", () => {
  assert.deepEqual(parseSubject(":sparkles: (api): Add pagination (#8)", "gitmoji"), {
    type: "+",
    breaking: false,
    scope: "api",
    description: "Add pagination",
  });
  assert.equal(parseSubject(":bug: (auth): Handle expired tokens", "gitmoji").type, "!");
  assert.equal(parseSubject(":construction_worker: (ci): Sync x", "gitmoji").type, "=");
  assert.equal(parseSubject(":memo: Fix the typo", "gitmoji"), null);
  assert.equal(parseSubject(":memo: (docs): Fix the typo", "gitmoji").type, "@");
  assert.equal(parseSubject(":not_a_code: (x): Y", "gitmoji").type, "*");
  assert.equal(parseSubject("Merge pull request #3 from x/y", "gitmoji"), null);
});

test("parseSubject flags gitmoji breaking changes with ! or :boom:", () => {
  assert.equal(parseSubject(":sparkles: (api)!: Rename the field", "gitmoji").breaking, true);
  assert.equal(parseSubject(":boom: (api): Drop v1", "gitmoji").breaking, true);
  assert.equal(parseSubject(":sparkles: (api): Add it", "gitmoji").breaking, false);
});

test("renderTemplate: a repository template, an empty section is dropped, an unknown placeholder fails", async () => {
  const { renderTemplate } = await import("./generate-release-notes.mjs");
  const parts = { version: "1.0.0", summary: "S", changelog: "C", contributors: "", compare: "L" };
  assert.equal(renderTemplate("# v{{version}}\n\n{{summary}}\n\n{{contributors}}\n\n{{compare}}\n", parts), "# v1.0.0\n\nS\n\nL\n");
  assert.throws(() => renderTemplate("{{sumary}}\n", parts), /unknown placeholder/);
});

test("generateReleaseNotes: the changelog is a collapsed list", () => {
  const commits = [{ sha: "a".repeat(40), subject: "+[x]: Add y", body: "", authorName: "Al", authorEmail: "" }];
  const out = generateReleaseNotes("1.0.0", commits, new Map());
  assert.match(out, /<details>\n<summary><h3>Changelog<\/h3><\/summary>\n\n- `✦ ❲x❳: Add y`\n\n<\/details>/);
});
