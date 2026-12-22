// The GitHub Actions workflows: CI, deploys, audits and action pinning.
import assert from "node:assert/strict";
import test from "node:test";
import { access, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function readProjectFile(relativePath) {
  return readFile(path.join(projectRoot, relativePath), "utf8");
}

// One job of a workflow: from its id line to the next job's.
function job(workflow, id) {
  const start = workflow.indexOf(`\n  ${id}:\n`);
  assert.ok(start >= 0, `job ${id}`);
  const next = workflow.slice(start + 1).search(/\n  [\w-]+:\r?\n/);
  return workflow.slice(start, next < 0 ? undefined : start + 1 + next);
}

test("CI builds once on pull requests and manual runs, and its audit and preview use that build", async () => {
  const ci = await readProjectFile(".github/workflows/ci.yml");
  assert.match(ci, /^name: CI$/m);
  assert.match(ci, /^on:\r?\n  pull_request:\r?\n  workflow_dispatch:\r?\n\r?\npermissions:/m);
  assert.match(ci, /^permissions:\r?\n  contents: read$/m);
  assert.match(
    ci,
    /^concurrency:\r?\n  group: ci-\$\{\{ github\.event\.pull_request\.number \|\| github\.ref \}\}\r?\n  cancel-in-progress: true$/m,
  );
  const jobs = ci.slice(ci.indexOf("\njobs:"));
  assert.deepEqual(
    [...jobs.matchAll(/^  ([\w-]+):$/gm)].map((match) => match[1]),
    ["build", "audit", "preview", "comment"],
  );
  // Check names are the job ids.
  assert.doesNotMatch(jobs, /^    name:/m);

  const build = job(ci, "build");
  assert.match(build, /node-version-file: \.nvmrc/);
  const steps = [
    "run: npm ci",
    "run: npm run audit:ci",
    "run: npm run format:check",
    "run: npm run verify",
    "run: npm test",
    "run: npm run build:dist",
    "uses: actions/upload-artifact@",
  ].map((step) => build.indexOf(step));
  assert.ok(steps.every((at) => at >= 0));
  assert.deepEqual(
    steps,
    [...steps].sort((a, b) => a - b),
  );
  assert.match(build, /name: Audit npm dependencies \(high and critical\)/);
  assert.match(
    build,
    /name: site-dist\r?\n\s+path: dist\/\r?\n\s+include-hidden-files: true\r?\n\s+if-no-files-found: error\r?\n\s+retention-days: 3/,
  );

  // The audit takes the build's payload; it installs and builds nothing.
  const audit = job(ci, "audit");
  assert.match(audit, /needs: build/);
  assert.match(audit, /uses: actions\/download-artifact@[\s\S]*?name: site-dist/);
  assert.doesNotMatch(audit, /npm (?:ci|run|test)/);
});

test("Cloudflare preview credentials run separately from pull-request build code", async () => {
  const deploy = await readProjectFile(".github/workflows/deploy.yml");
  const ci = await readProjectFile(".github/workflows/ci.yml");
  const preview = job(ci, "preview");

  assert.doesNotMatch(deploy, /\n    env:\r?\n      CLOUDFLARE_API_TOKEN:/);
  assert.match(
    deploy,
    /- name: Deploy to Cloudflare Pages[\s\S]*?env:[\s\S]*?CLOUDFLARE_API_TOKEN:/,
  );
  assert.match(preview, /needs: build/);
  assert.match(
    preview,
    /if: github\.event_name == 'pull_request' && github\.event\.pull_request\.head\.repo\.full_name == github\.repository/,
  );
  assert.match(preview, /uses: actions\/download-artifact@/);
  // The preview job installs the Wrangler the lockfile resolves, read by the build job.
  const build = job(await readProjectFile(".github/workflows/ci.yml"), "build");
  assert.match(build, /wrangler: \$\{\{ steps\.wrangler\.outputs\.version \}\}/);
  assert.match(build, /packages\['node_modules\/wrangler'\]\.version/);
  assert.match(build, /=~ \^\[0-9\]\+\\\.\[0-9\]\+\\\.\[0-9\]\+\$/);
  assert.match(preview, /WRANGLER_VERSION: \$\{\{ needs\.build\.outputs\.wrangler \}\}/);
  assert.ok(
    preview.includes(
      'npm install --global --ignore-scripts --no-audit --no-fund "wrangler@$WRANGLER_VERSION"',
    ),
  );
  assert.match(
    preview,
    /- name: Deploy preview to Cloudflare Pages[\s\S]*?env:[\s\S]*?CLOUDFLARE_API_TOKEN:/,
  );
  assert.doesNotMatch(preview, /npx wrangler/);
  assert.doesNotMatch(preview, /actions\/checkout@/);
  assert.doesNotMatch(preview, /\brun:\s*npm ci\b/);
  assert.doesNotMatch(preview, /npm run build:dist/);
});

test("deploy workflows expose environment metadata and use explicit missing-credential policies", async () => {
  const deploy = await readProjectFile(".github/workflows/deploy.yml");
  const preview = job(await readProjectFile(".github/workflows/ci.yml"), "preview");

  assert.match(
    deploy,
    /environment:\r?\n\s+name:\s*production\r?\n\s+url:\s*https:\/\/alexnava\.me\//,
  );
  assert.match(
    preview,
    /environment:\r?\n\s+name:\s*preview\r?\n\s+url:\s*\$\{\{\s*steps\.deploy\.outputs\.url\s*\}\}/,
  );
  assert.match(deploy, /Production deploy requires[\s\S]*?exit 1/);
  assert.doesNotMatch(deploy, /skipping deploy/i);
  assert.match(preview, /ready=false[\s\S]*?skipping preview deploy[\s\S]*?exit 0/i);
  // Configured but invalid credentials fail production and previews alike.
  for (const workflow of [deploy, preview])
    assert.match(
      workflow,
      /if ! (?:npx )?wrangler pages project list[^\n]*\n[^\n]*::error::[^\n]*\n\s+exit 1/,
    );
});

test("Cloudflare credentials are two repository secrets, set only on the steps that use them", async () => {
  const workflowDir = path.join(projectRoot, ".github", "workflows");
  let steps = 0;
  for (const file of (await readdir(workflowDir)).filter((name) => /\.ya?ml$/.test(name))) {
    const workflow = await readProjectFile(path.join(".github", "workflows", file));
    assert.doesNotMatch(workflow, /\$\{\{\s*vars\./, `${file} reads no Actions variables`);
    for (const [, name] of workflow.matchAll(/secrets\.(\w+)/g))
      assert.ok(
        ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"].includes(name),
        `${file}: ${name}`,
      );
    // Workflow and job env blocks carry no secret; each step's env names both.
    for (const env of workflow.matchAll(/^( *)env:\r?\n((?:\1  .*\r?\n)+)/gm)) {
      const [, indent, body] = env;
      if (!body.includes("secrets.")) continue;
      assert.equal(indent.length, 8, `${file}: secrets only in a step's env`);
      assert.match(body, /CLOUDFLARE_API_TOKEN: \$\{\{ secrets\.CLOUDFLARE_API_TOKEN \}\}/);
      assert.match(body, /CLOUDFLARE_ACCOUNT_ID: \$\{\{ secrets\.CLOUDFLARE_ACCOUNT_ID \}\}/);
      steps++;
    }
  }
  assert.ok(steps >= 8, `${steps} credentialed steps`);
});

test("deploys smoke-check what they published: production through the shared script, previews inline", async () => {
  const deploy = await readProjectFile(".github/workflows/deploy.yml");
  const preview = await readProjectFile(".github/workflows/ci.yml");
  const smoke = await readProjectFile(".github/scripts/smoke-pages.sh");

  // The script's own behaviour is tested in smoke-pages.test.mjs.
  assert.match(deploy, /run:\s*bash \.github\/scripts\/smoke-pages\.sh "\$DEPLOYMENT_URL"/);
  assert.match(
    smoke,
    /\[\[ ! "\$deployment_url" =~ \^https:\/\/\[a-z0-9-\]\+\\\.alexnava-me\\\.pages\\\.dev\$\s*\]\]/,
  );
  assert.match(smoke, /for attempt in /, "the deployment URL is retried");
  assert.doesNotMatch(smoke, /--location/);
  assert.match(preview, /PREVIEW_URL:\s*\$\{\{\s*steps\.deploy\.outputs\.url\s*\}\}/);
  assert.match(preview, /short_branch="preview-\$\{branch_slug\}"/);
  assert.match(preview, /\[ "\$status" = "200" \]/);
  assert.match(preview, /\[ "\$effective_host" = "\$expected_host" \]/);
  assert.doesNotMatch(preview, /--location/);
  assert.match(preview, /c\.user\?\.login === 'github-actions\[bot\]'/);
  assert.match(
    preview,
    /comment:\r?\n\s+if:[^\r\n]*needs\.preview\.outputs\.ready[^\r\n]*\r?\n\s+needs: preview[\s\S]*?permissions:\r?\n\s+contents: read\r?\n\s+pull-requests: write/,
  );
  assert.doesNotMatch(preview, /^permissions:\r?\n\s+contents: read\r?\n\s+pull-requests: write/m);
});

test("dependency auditing gates every build and deploy workflow at high severity", async () => {
  const packageJson = JSON.parse(await readProjectFile("package.json"));
  const workflowNames = ["ci.yml", "deploy.yml"];

  assert.equal(packageJson.scripts["audit:ci"], "npm audit --audit-level=high");
  for (const workflowName of workflowNames) {
    const workflow = await readProjectFile(path.join(".github", "workflows", workflowName));
    assert.match(workflow, /run:\s*npm run audit:ci/);
  }
});

test("Lighthouse uses repository artifacts and hard performance-quality budgets", async () => {
  const lighthouse = JSON.parse(await readProjectFile("lighthouserc.json"));
  const workflow = job(await readProjectFile(".github/workflows/ci.yml"), "audit");
  const { collect, assert: assertionConfig } = lighthouse.ci;
  const assertions = assertionConfig.assertions;

  assert.equal(collect.numberOfRuns, 3);
  assert.equal(collect.staticDistDir, "./dist");
  assert.deepEqual(collect.url, ["http://localhost/"]);
  assert.equal(assertionConfig.aggregationMethod, "median");
  assert.deepEqual(assertions["categories:performance"], ["error", { minScore: 0.8 }]);
  assert.deepEqual(assertions["categories:accessibility"], ["error", { minScore: 1 }]);
  assert.deepEqual(assertions["categories:best-practices"], ["error", { minScore: 0.95 }]);
  assert.deepEqual(assertions["categories:seo"], ["error", { minScore: 1 }]);
  assert.deepEqual(assertions["largest-contentful-paint"], ["error", { maxNumericValue: 2500 }]);
  assert.deepEqual(assertions["cumulative-layout-shift"], ["error", { maxNumericValue: 0.1 }]);
  assert.deepEqual(assertions["total-blocking-time"], ["error", { maxNumericValue: 200 }]);
  assert.match(workflow, /configPath: \.\/lighthouserc\.json/);
  assert.match(workflow, /uploadArtifacts:\s*true/);
  assert.match(workflow, /temporaryPublicStorage:\s*false/);
  assert.doesNotMatch(workflow, /pull-requests:\s*write/);
});

test("Cloudflare audit is scheduled, manual and least-privilege, and runs the scripts in .github/scripts", async () => {
  const workflow = await readProjectFile(".github/workflows/cloudflare-audit.yml");

  assert.match(workflow, /schedule:\r?\n\s+- cron:\s*"[^"]+"/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /^permissions:\r?\n  contents: read$/m);
  const jobs = workflow.slice(workflow.indexOf("\njobs:"));
  assert.deepEqual(
    [...jobs.matchAll(/^  ([\w-]+):$/gm)].map((match) => match[1]),
    ["pages-project", "edge-settings"],
  );

  const project = job(workflow, "pages-project");
  assert.match(project, /if: github\.ref == 'refs\/heads\/main'/);
  assert.match(project, /environment:\r?\n\s+name: production/);
  assert.match(project, /run: bash \.github\/scripts\/cloudflare-audit\.sh project/);
  assert.match(project, /run: bash \.github\/scripts\/cloudflare-audit\.sh headers/);

  // The edge checks need no credentials.
  const edge = job(workflow, "edge-settings");
  assert.match(edge, /if: github\.ref == 'refs\/heads\/main'/);
  assert.match(edge, /permissions:\r?\n\s+contents: read/);
  assert.doesNotMatch(edge, /secrets\.|environment:/);
  assert.match(edge, /run: bash \.github\/scripts\/cloudflare-edge-settings\.sh/);
});

test("Cloudflare audit scripts never follow redirects, trace commands or keep raw project data, and stay off the rollback path", async () => {
  const audit = await readProjectFile(".github/scripts/cloudflare-audit.sh");
  const edge = await readProjectFile(".github/scripts/cloudflare-edge-settings.sh");
  const headers = await readProjectFile(".github/scripts/headers.sh");

  for (const script of [audit, edge, headers]) {
    assert.doesNotMatch(script, /set -x|set -o xtrace/);
    assert.doesNotMatch(script, /--location\b|\scurl[^\n]*\s-L\b/);
  }
  for (const script of [audit, edge]) {
    assert.match(script, /^set -euo pipefail$/m);
    assert.match(script, /--max-redirs 0/);
    assert.match(script, /^source "\$\(dirname "\$0"\)\/headers\.sh"$/m);
  }
  assert.doesNotMatch(edge, /CLOUDFLARE_|Authorization|api\.cloudflare\.com/);
  // The live policy is compared with the one public/_headers publishes, so the two cannot drift.
  assert.match(audit, /Content-Security-Policy:\[\[:space:\]\]\*\/\/p' public\/_headers/);
  assert.doesNotMatch(audit, /worker-src 'none'/);
  assert.doesNotMatch(headers, /CLOUDFLARE_|Authorization/);

  // The raw project response stays in the runner's temp and only jq reads it.
  assert.match(audit, /raw_project="\$RUNNER_TEMP\//);
  for (const line of audit.split("\n").filter((entry) => entry.includes("$raw_project")))
    assert.match(line, /raw_project=|--output "\$raw_project"|^\s*(?:'\s*)?"\$raw_project"/, line);

  // A rollback cannot change a dashboard setting, so none of this is on that path.
  const smoke = await readProjectFile(".github/scripts/smoke-pages.sh");
  const deploy = await readProjectFile(".github/workflows/deploy.yml");
  for (const rollbackPath of [smoke, deploy]) {
    assert.doesNotMatch(
      rollbackPath,
      /no-store|email-protection|Accept-Encoding|cloudflareinsights/i,
    );
    assert.doesNotMatch(
      rollbackPath,
      /cloudflare-audit|cloudflare-edge-settings|edge-settings|headers\.sh/,
    );
  }
});

test("CodeQL reports its required checks on every pull request, with default setup's coverage", async () => {
  const codeql = await readProjectFile(".github/workflows/codeql.yml");
  // No branch or path filter, and no job-level if: a missing required check
  // blocks the merge, and a skipped one passes it.
  assert.match(
    codeql,
    /^on:\r?\n(?:  #.*\r?\n)*  pull_request:\r?\n  push:\r?\n    branches:\r?\n      - main\r?\n  schedule:\r?\n    - cron: "\d+ \d+ \* \* \d"\r?\n  workflow_dispatch:\r?\n\r?\npermissions:/m,
  );
  assert.doesNotMatch(codeql, /pull_request_target|paths(?:-ignore)?:/);
  assert.match(codeql, /^permissions:\r?\n  contents: read$/m);
  assert.match(
    codeql,
    /^  group: codeql-\$\{\{ github\.event\.pull_request\.number \|\| github\.ref \}\}\r?\n  cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}$/m,
  );

  const analyze = job(codeql, "analyze");
  assert.doesNotMatch(analyze, /^    if:/m);
  // Branch protection requires the actions and javascript-typescript checks by name.
  assert.match(analyze, /^    name: Analyze \(\$\{\{ matrix\.language \}\}\)$/m);
  const languages = analyze.match(/^        language:\r?\n((?:          - .+\r?\n)+)/m);
  assert.deepEqual(languages?.[1].match(/[\w-]+(?=\r?\n)/g), [
    "actions",
    "javascript-typescript",
    "python",
  ]);
  assert.match(analyze, /^      fail-fast: false$/m);
  assert.match(
    analyze,
    /^    permissions:\r?\n      contents: read\r?\n      security-events: write\r?\n    strategy:/m,
  );
  assert.match(analyze, /^          build-mode: none$/m);
  assert.doesNotMatch(analyze, /queries:|config(?:-file)?:|threat-models/);
  // Default setup's categories: alert history is kept per category.
  assert.match(analyze, /^          category: \/language:\$\{\{ matrix\.language \}\}$/m);
  // The action refuses to run its steps at different versions.
  const pins = [...analyze.matchAll(/github\/codeql-action\/(\w+)@(\S+)/g)];
  assert.deepEqual(
    pins.map(([, step]) => step),
    ["init", "analyze"],
  );
  assert.equal(pins[0][2], pins[1][2]);
});

test("production deploy is workflow-owned and explicitly publishes main", async () => {
  const deploy = await readProjectFile(".github/workflows/deploy.yml");

  assert.match(deploy, /npx wrangler pages deploy dist --project-name=alexnava-me --branch=main/);
  assert.match(deploy, /if:\s*github\.ref == 'refs\/heads\/main'/);
  assert.match(deploy, /group:\s*pages-production\r?\n\s+cancel-in-progress:\s*false/);
});

test("deploy is the full gate on main: audit, format, verify, test and build before publishing", async () => {
  const deploy = await readProjectFile(".github/workflows/deploy.yml");
  assert.match(
    deploy,
    /^on:\r?\n  push:\r?\n    branches:\r?\n      - main\r?\n  workflow_dispatch:/m,
  );
  assert.match(deploy, /node-version-file: \.nvmrc/);
  const steps = [
    "run: npm ci",
    "run: npm run audit:ci",
    "run: npm run format:check",
    "run: npm run verify",
    "run: npm test",
    "run: npm run build:dist",
    "name: Deploy to Cloudflare Pages",
  ].map((step) => deploy.indexOf(step));
  assert.ok(steps.every((at) => at >= 0));
  assert.deepEqual(
    steps,
    [...steps].sort((a, b) => a - b),
  );
  assert.match(deploy, /name: Audit npm dependencies \(high and critical\)/);
});

test("production deploy captures and verifies an automatic Pages rollback target", async () => {
  const deploy = await readProjectFile(".github/workflows/deploy.yml");
  const smoke = await readProjectFile(".github/scripts/smoke-pages.sh");

  await access(path.join(projectRoot, ".github", "scripts", "smoke-pages.sh"));
  assert.match(
    deploy,
    /https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/\$CLOUDFLARE_ACCOUNT_ID\/pages\/projects\/alexnava-me"/,
  );
  assert.match(deploy, /\.result\.canonical_deployment\.environment == "production"/);
  assert.match(deploy, /\.result\.canonical_deployment\.latest_stage\.status == "success"/);
  assert.match(deploy, /deployment_id=\$deployment_id/);
  assert.match(deploy, /deployment_url=\$\{deployment_url%\/\}/);
  assert.match(
    deploy,
    /if:\s*failure\(\) && steps\.deploy\.outcome == 'success'[\s\S]*?\/deployments\/\$PREVIOUS_DEPLOYMENT_ID\/rollback/,
  );
  assert.match(
    deploy,
    /if:\s*failure\(\) && steps\.deploy\.outcome == 'success' && steps\.rollback\.outcome == 'success'/,
  );
  assert.equal(
    (deploy.match(/bash \.github\/scripts\/smoke-pages\.sh/g) || []).length,
    2,
    "new deployments and rollbacks must use the same smoke script",
  );
  assert.match(
    deploy,
    /bash \.github\/scripts\/smoke-pages\.sh "\$PREVIOUS_DEPLOYMENT_URL" --rollback/,
  );
  assert.doesNotMatch(deploy, /"\$DEPLOYMENT_URL" --rollback/);
  assert.match(deploy, /previous deployment was restored and verified\.[\s\S]*?exit 1/);
  assert.doesNotMatch(smoke, /CLOUDFLARE_(API_TOKEN|ACCOUNT_ID)/);
});

test("every workflow action is pinned to a full commit SHA with its version on the same line", async () => {
  const workflowDir = path.join(projectRoot, ".github", "workflows");
  const workflowFiles = (await readdir(workflowDir)).filter((file) => /\.ya?ml$/.test(file));
  let uses = 0;
  for (const file of workflowFiles) {
    const lines = (await readProjectFile(path.join(".github", "workflows", file))).split(/\r?\n/);
    lines.forEach((line, index) => {
      const action = line.match(/^\s*(?:- )?uses:\s*([^\s@]+)@(\S+)(?:\s+#\s*(\S+))?\s*$/);
      if (!action || action[1].startsWith("./")) return;
      uses++;
      assert.match(action[2], /^[a-f0-9]{40}$/, `${file}: ${action[1]} must use a full commit SHA`);
      // On the same line, so Dependabot rewrites the version when it bumps the SHA.
      assert.match(
        action[3] ?? "",
        /^v\d/,
        `${file}: ${action[1]} names its version after the SHA`,
      );
      assert.doesNotMatch(
        lines[index - 1],
        /^\s*# \S+@v\d/,
        `${file}: ${action[1]} has a stale comment above`,
      );
    });
  }
  assert.ok(uses > 0, "expected at least one GitHub Action use");
});

test("checkouts never persist credentials", async () => {
  const workflowDir = path.join(projectRoot, ".github", "workflows");
  let count = 0;
  for (const file of (await readdir(workflowDir)).filter((name) => /\.ya?ml$/.test(name))) {
    const workflow = await readProjectFile(path.join(".github", "workflows", file));
    const checkouts =
      workflow.match(
        /uses: actions\/checkout@\S+(?: # \S+)?(?:\r?\n\s+with:[\s\S]*?)?(?=\r?\n\s+- |\r?\n\s*\r?\n|$)/g,
      ) || [];
    for (const checkout of checkouts)
      assert.match(checkout, /persist-credentials:\s*false/, `${file}: ${checkout}`);
    count += checkouts.length;
  }
  assert.ok(count > 0, "expected at least one checkout");
});
