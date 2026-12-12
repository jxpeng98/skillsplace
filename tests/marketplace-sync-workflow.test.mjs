import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function readWorkflow(source = "marketplace-sources") {
  const workflowPath = path.join(root, ".github/workflows", `sync-${source}.yml`);
  return (await readFile(workflowPath, "utf8")).replace(/\r\n/g, "\n");
}

test("Skills and Qiongli have separate manual triggers and staggered daily schedules", async () => {
  const schedules = new Set();
  for (const source of ["skills", "qiongli"]) {
    const workflow = await readWorkflow(source);
    assert.match(workflow, /^  workflow_dispatch:/m);
    const schedule = workflow.match(/^  schedule:\n    - cron: "(\d+ \d+) \* \* \*"$/m);
    assert.ok(schedule, `expected a daily schedule for ${source}`);
    schedules.add(schedule[1]);
    assert.match(workflow, /contents: write/);
    assert.match(workflow, /pull-requests: write/);
    assert.match(workflow, /uses: \.\/\.github\/workflows\/sync-marketplace-sources\.yml/);
    assert.ok(workflow.includes(`source: ${source}\n`));
  }
  assert.equal(schedules.size, 2);
});

test("the shared workflow checks out and runs only the selected source", async () => {
  const workflow = await readWorkflow();
  assert.match(workflow, /^  workflow_call:/m);
  assert.doesNotMatch(workflow, /^  (schedule|workflow_dispatch):/m);
  const steps = workflow.split(/^      - name: /m).slice(1);
  const checkout = steps.find((step) => step.includes("repository: jxpeng98/skills"));
  const skills = steps.find((step) => step.includes("run: npm run sync:skills"));
  const qiongli = steps.find((step) => step.includes("run: npm run sync:qiongli"));
  assert.match(checkout, /if: inputs.source == 'skills'/);
  assert.match(checkout, /path: skills\n/);
  assert.match(skills, /if: inputs.source == 'skills'/);
  assert.match(qiongli, /if: inputs.source == 'qiongli'/);
  assert.match(qiongli, /GITHUB_TOKEN: \$\{\{ github\.token \}\}/);
});

test("each source validates before opening its own catalog PR", async () => {
  const workflow = await readWorkflow();
  assert.match(workflow, /group: sync-marketplace-\$\{\{ inputs.source \}\}/);
  assert.match(workflow, /run: npm run validate\b[\s\S]+id: sync-summary[\s\S]+id: create-pr/);
  assert.match(workflow, /SYNC_SOURCE: \$\{\{ inputs.source \}\}/);
  assert.match(workflow, /run: node scripts\/summarize-marketplace-sync\.mjs/);
  assert.match(workflow, /uses: peter-evans\/create-pull-request@v6/);
  assert.match(workflow, /path: skillsplace/);
  assert.match(workflow, /branch: chore\/sync-\$\{\{ inputs.source \}\}/);
  assert.match(workflow, /title: \$\{\{ steps\.sync-summary\.outputs\.pr_title \}\}/);
  assert.match(workflow, /commit-message: \$\{\{ steps\.sync-summary\.outputs\.commit_message \}\}/);
  assert.match(workflow, /body: \$\{\{ steps\.sync-summary\.outputs\.pr_body \}\}/);
});

test("external marketplace sync workflow enables auto-merge after opening a pull request", async () => {
  const workflow = await readWorkflow();

  assert.match(workflow, /id: create-pr/);
  assert.match(workflow, /if: steps\.create-pr\.outputs\.pull-request-number != ''/);
  assert.match(workflow, /GH_TOKEN: \$\{\{ github\.token \}\}/);
  assert.match(
    workflow,
    /gh pr merge --squash --auto --delete-branch "\$\{\{ steps\.create-pr\.outputs\.pull-request-number \}\}"/
  );
});
