// bb-plugin-review-desk — host entry. Runs on the machine that holds the
// repository: git for worktrees and diffs, gh for GitHub. Pure functions
// over child processes; no plugin storage here.
import { execFile } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { experimental_defineHostEntry } from "@get-bb/plugin-sdk/host";
import { hostContract, type ChangedFile, type GhPr, type GhThread } from "./host-contract";
import { BUILD_GIST_SCRIPT, DIFFMAP_COMMIT, DIFFMAP_REPO, VIEWER_PATCH } from "./diffmap-toolkit";

const execFileAsync = promisify(execFile);
const MAX_BUFFER = 64 * 1024 * 1024;

async function run(cmd: string, args: string[], options: { cwd?: string; input?: string; allowFailure?: boolean } = {}): Promise<{ stdout: string; stderr: string; code: number }> {
  try {
    const child = execFileAsync(cmd, args, { cwd: options.cwd, maxBuffer: MAX_BUFFER, encoding: "utf8" });
    if (options.input !== undefined && child.child.stdin) {
      child.child.stdin.end(options.input);
    }
    const { stdout, stderr } = await child;
    return { stdout, stderr, code: 0 };
  } catch (cause) {
    const err = cause as { stdout?: string; stderr?: string; code?: number | string; message?: string };
    if (options.allowFailure) {
      return { stdout: err.stdout ?? "", stderr: err.stderr ?? err.message ?? "", code: typeof err.code === "number" ? err.code : 1 };
    }
    throw new Error(`${cmd} ${args.slice(0, 4).join(" ")}… failed: ${(err.stderr || err.message || "").trim().slice(0, 600)}`);
  }
}

const git = (cwd: string, args: string[], allowFailure = false) => run("git", args, { cwd, allowFailure });

function ghJson<T>(text: string): T {
  return JSON.parse(text) as T;
}

// ---------------------------------------------------------------------------
// Git
// ---------------------------------------------------------------------------

function statusFromLetter(letter: string): ChangedFile["status"] {
  switch (letter[0]) {
    case "A": return "added";
    case "M": return "modified";
    case "D": return "deleted";
    case "R": return "renamed";
    case "C": return "copied";
    case "T": return "type_changed";
    default: return "unknown";
  }
}

async function listFiles(worktree: string, baseSha: string, headSha: string): Promise<ChangedFile[]> {
  const [status, numstat] = await Promise.all([
    git(worktree, ["diff", "--name-status", "-M", "-z", baseSha, headSha]),
    git(worktree, ["diff", "--numstat", "-M", "-z", baseSha, headSha]),
  ]);
  const files = new Map<string, ChangedFile>();
  const parts = status.stdout.split("\0").filter((p) => p !== "");
  for (let i = 0; i < parts.length; i++) {
    const letter = parts[i];
    if (letter.startsWith("R") || letter.startsWith("C")) {
      const oldPath = parts[++i];
      const newPath = parts[++i];
      files.set(newPath, { path: newPath, oldPath, status: statusFromLetter(letter), additions: 0, deletions: 0, binary: false });
    } else {
      const p = parts[++i];
      files.set(p, { path: p, oldPath: null, status: statusFromLetter(letter), additions: 0, deletions: 0, binary: false });
    }
  }
  // numstat -z: "add\tdel\tpath\0" or for renames "add\tdel\0old\0new\0"
  const nparts = numstat.stdout.split("\0").filter((p) => p !== "");
  for (let i = 0; i < nparts.length; i++) {
    const fields = nparts[i].split("\t");
    if (fields.length < 2) continue;
    const [add, del] = fields;
    let p: string;
    if (fields.length >= 3 && fields[2] !== "") {
      p = fields[2];
    } else {
      i++; // old path
      p = nparts[++i];
    }
    const file = files.get(p);
    if (file === undefined) continue;
    if (add === "-" || del === "-") file.binary = true;
    else {
      file.additions = Number(add);
      file.deletions = Number(del);
    }
  }
  return [...files.values()].sort((a, b) => a.path.localeCompare(b.path));
}

async function showFile(worktree: string, sha: string, filePath: string): Promise<{ content: string | null; binary: boolean }> {
  const result = await run("git", ["show", `${sha}:${filePath}`], { cwd: worktree, allowFailure: true });
  if (result.code !== 0) return { content: null, binary: false };
  if (result.stdout.includes("\0")) return { content: null, binary: true };
  return { content: result.stdout, binary: false };
}

// ---------------------------------------------------------------------------
// GitHub via gh
// ---------------------------------------------------------------------------

interface GhPrView {
  headRepositoryOwner: { login: string } | null;
  headRepository: { name: string } | null;
  number: number;
  title: string;
  body: string;
  state: string;
  isDraft: boolean;
  url: string;
  author: { login: string } | null;
  baseRefName: string;
  headRefName: string;
  headRefOid: string;
  baseRefOid: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  reviewDecision: string | null;
  mergeable: string | null;
  updatedAt: string;
  labels: { name: string }[];
  statusCheckRollup: { name?: string; context?: string; status?: string; state?: string; conclusion?: string | null; detailsUrl?: string | null; targetUrl?: string | null }[] | null;
  reviewRequests: { login?: string; name?: string }[] | null;
  reviews: { author: { login: string } | null; state: string }[] | null;
  assignees: { login: string }[] | null;
  commits: { oid: string; messageHeadline: string; committedDate: string; authors: { login?: string; name?: string }[] }[] | null;
  createdAt: string;
}

async function ghPr(owner: string, repo: string, number: number): Promise<GhPr> {
  const fields = "number,title,body,state,isDraft,url,author,baseRefName,headRefName,headRefOid,baseRefOid,additions,deletions,changedFiles,reviewDecision,mergeable,updatedAt,createdAt,labels,statusCheckRollup,reviewRequests,reviews,assignees,commits,headRepositoryOwner,headRepository";
  const result = await run("gh", ["pr", "view", String(number), "--repo", `${owner}/${repo}`, "--json", fields]);
  const view = ghJson<GhPrView>(result.stdout);
  const reviewers = new Map<string, string>();
  // Each reviewer's latest decision: a comment-only review (a reply on a thread, say) does not undo an approval or a change request.
  for (const r of view.reviews ?? []) {
    if (!r.author || r.state === "PENDING") continue;
    if (r.state !== "COMMENTED" || !reviewers.has(r.author.login) || reviewers.get(r.author.login) === "COMMENTED") reviewers.set(r.author.login, r.state);
  }
  for (const r of view.reviewRequests ?? []) {
    const login = r.login ?? r.name;
    if (login && !reviewers.has(login)) reviewers.set(login, "REQUESTED");
  }
  return {
    reviewers: [...reviewers.entries()].map(([login, state]) => ({ login, state })),
    assignees: (view.assignees ?? []).map((a) => a.login),
    commits: (view.commits ?? []).map((c) => ({ sha: c.oid, title: c.messageHeadline, author: c.authors[0]?.login ?? c.authors[0]?.name ?? "unknown", date: c.committedDate })),
    createdAt: view.createdAt,
    number: view.number,
    title: view.title,
    body: view.body ?? "",
    state: view.state,
    isDraft: view.isDraft,
    url: view.url,
    author: view.author ? { login: view.author.login } : null,
    baseRefName: view.baseRefName,
    headRefName: view.headRefName,
    headRefOid: view.headRefOid,
    headOwner: view.headRepositoryOwner?.login ?? null,
    headRepo: view.headRepository?.name ?? null,
    baseRefOid: view.baseRefOid,
    additions: view.additions,
    deletions: view.deletions,
    changedFiles: view.changedFiles,
    reviewDecision: view.reviewDecision ?? null,
    mergeable: view.mergeable ?? null,
    updatedAt: view.updatedAt,
    labels: (view.labels ?? []).map((l) => l.name),
    checks: (view.statusCheckRollup ?? []).map((c) => ({
      name: c.name ?? c.context ?? "check",
      status: c.status ?? c.state ?? "unknown",
      conclusion: c.conclusion ?? (c.state ?? null),
      url: c.detailsUrl ?? c.targetUrl ?? null,
    })),
  };
}

const THREADS_QUERY = `
query($owner: String!, $repo: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $number) {
      reviewThreads(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id isResolved isOutdated path line originalLine startLine diffSide
          comments(first: 50) {
            nodes { id databaseId author { login } body createdAt url }
          }
        }
      }
    }
  }
}`;

interface ThreadsPage {
  data: {
    repository: {
      pullRequest: {
        reviewThreads: {
          pageInfo: { hasNextPage: boolean; endCursor: string | null };
          nodes: {
            id: string; isResolved: boolean; isOutdated: boolean; path: string; line: number | null; originalLine: number | null; startLine: number | null; diffSide: "LEFT" | "RIGHT";
            comments: { nodes: { id: string; databaseId: number | null; author: { login: string } | null; body: string; createdAt: string; url: string | null }[] };
          }[];
        };
      };
    };
  };
}

async function ghThreads(owner: string, repo: string, number: number): Promise<GhThread[]> {
  const threads: GhThread[] = [];
  let after: string | null = null;
  for (let page = 0; page < 20; page++) {
    const args = ["api", "graphql", "-f", `query=${THREADS_QUERY}`, "-F", `owner=${owner}`, "-F", `repo=${repo}`, "-F", `number=${number}`];
    if (after !== null) args.push("-F", `after=${after}`);
    const result = await run("gh", args);
    const data = ghJson<ThreadsPage>(result.stdout).data.repository.pullRequest.reviewThreads;
    for (const node of data.nodes) {
      threads.push({
        id: node.id,
        isResolved: node.isResolved,
        isOutdated: node.isOutdated,
        path: node.path,
        line: node.line,
        originalLine: node.originalLine,
        startLine: node.startLine,
        side: node.diffSide,
        comments: node.comments.nodes.map((c) => ({
          id: c.id,
          databaseId: c.databaseId,
          author: c.author?.login ?? "ghost",
          body: c.body,
          createdAt: c.createdAt,
          url: c.url,
        })),
      });
    }
    if (!data.pageInfo.hasNextPage || data.pageInfo.endCursor === null) break;
    after = data.pageInfo.endCursor;
  }
  return threads;
}

/** The checkout's remote whose URL points at owner/repo, or null. */
async function remoteFor(repoPath: string, owner: string, repo: string): Promise<string | null> {
  const lines = (await git(repoPath, ["remote", "-v"], true)).stdout.split("\n").map((l) => l.split(/\s+/));
  const wanted = `${owner}/${repo}`.toLowerCase();
  return lines.find(([, url]) => url !== undefined && url.toLowerCase().replace(/\.git$/, "").endsWith(wanted))?.[0] ?? null;
}

// ---------------------------------------------------------------------------
// diffmap viewer toolkit
// ---------------------------------------------------------------------------

function toolkitPaths(dataDir: string) {
  const root = path.join(dataDir, "diffmap", DIFFMAP_COMMIT.slice(0, 12));
  return { root, repo: path.join(root, "repo"), dist: path.join(root, "dist"), ready: path.join(root, ".ready"), script: path.join(root, "build-gist.mts") };
}

let toolkitBuild: Promise<void> | null = null;

/** Clone diffmap at the pinned commit, patch it, install without scripts, and build the gist viewer; once per commit. */
async function ensureToolkit(dataDir: string): Promise<ReturnType<typeof toolkitPaths>> {
  const t = toolkitPaths(dataDir);
  if (existsSync(t.ready)) return t;
  toolkitBuild ??= (async () => {
    mkdirSync(t.root, { recursive: true });
    if (!existsSync(path.join(t.repo, ".git"))) {
      rmSync(t.repo, { recursive: true, force: true });
      await run("git", ["clone", "--quiet", DIFFMAP_REPO, t.repo]);
    }
    await git(t.repo, ["fetch", "--quiet", "origin", DIFFMAP_COMMIT], true);
    await git(t.repo, ["checkout", "--quiet", "--force", DIFFMAP_COMMIT]);
    await run("git", ["apply", "--whitespace=nowarn", "-"], { cwd: t.repo, input: VIEWER_PATCH });
    await run("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: t.repo });
    await run(path.join(t.repo, "node_modules", ".bin", "vite"), ["build", "--config", "vite.gist.config.ts", "--base", "./", "--outDir", t.dist, "--emptyOutDir"], { cwd: t.repo });
    writeFileSync(t.script, BUILD_GIST_SCRIPT);
    writeFileSync(t.ready, DIFFMAP_COMMIT);
  })().finally(() => {
    toolkitBuild = null;
  });
  await toolkitBuild;
  return t;
}

function listTree(dir: string, prefix = ""): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? listTree(path.join(dir, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`],
  );
}

// ---------------------------------------------------------------------------
// Host entry
// ---------------------------------------------------------------------------

export default experimental_defineHostEntry({
  contract: hostContract,
  handlers: {
    async repo_remove_worktree({ repoPath, worktree }) {
      const listed = (await git(repoPath, ["worktree", "list", "--porcelain"])).stdout;
      if (!listed.includes(`worktree ${worktree}\n`)) {
        await git(repoPath, ["worktree", "prune"]);
        return { removed: false, reason: "not a registered worktree" };
      }
      const dirty = (await git(worktree, ["status", "--porcelain"])).stdout.trim() !== "";
      if (dirty) return { removed: false, reason: "has local changes" };
      await git(repoPath, ["worktree", "remove", "--force", worktree]);
      return { removed: true, reason: null };
    },
    async repo_clone({ owner, repo, dest }, context) {
      const target = dest === "" ? path.join(context.experimental_paths.dataDir, "repos", `${owner}__${repo}`) : dest;
      mkdirSync(path.dirname(target), { recursive: true });
      if (!existsSync(path.join(target, ".git"))) {
        await run("gh", ["repo", "clone", `${owner}/${repo}`, target, "--", "--filter=blob:none"]);
      }
      return { repoPath: target };
    },
    async repo_prepare({ repoPath, number, headSha, baseRefName, worktreesDir, key, fetch, owner, repo }, context) {
      const remote = owner !== undefined && repo !== undefined ? (await remoteFor(repoPath, owner, repo)) ?? "origin" : "origin";
      if (fetch !== false) await git(repoPath, ["fetch", "--quiet", remote, `+refs/pull/${number}/head:refs/review-desk/pr-${number}`, `+refs/heads/${baseRefName}:refs/remotes/${remote}/${baseRefName}`]);
      // Worktrees live outside bb's data dir: the chat and helper threads run in
      // them, and bb refuses to spawn a thread into an unmanaged path inside its
      // own storage.
      const dir = worktreesDir === "" ? path.join(homedir(), ".review-desk", "worktrees") : worktreesDir;
      mkdirSync(dir, { recursive: true });
      const worktree = path.join(dir, key);
      const listed = (await git(repoPath, ["worktree", "list", "--porcelain"])).stdout;
      const isRegistered = (p: string) => listed.includes(`worktree ${p}\n`);
      // Earlier versions kept worktrees under the plugin's host data dir; a clean one is removed on the way out.
      const legacy = path.join(context.experimental_paths.dataDir, "worktrees", key);
      if (legacy !== worktree && isRegistered(legacy)) {
        const dirty = (await git(legacy, ["status", "--porcelain"])).stdout.trim() !== "";
        if (!dirty) await git(repoPath, ["worktree", "remove", "--force", legacy]);
      }
      const registered = isRegistered(worktree);
      if (existsSync(worktree) && !registered) rmSync(worktree, { recursive: true, force: true });
      if (!registered) {
        await git(repoPath, ["worktree", "prune"]);
        await git(repoPath, ["worktree", "add", "--detach", worktree, headSha]);
      } else {
        const current = (await git(worktree, ["rev-parse", "HEAD"])).stdout.trim();
        if (current !== headSha) {
          const dirty = (await git(worktree, ["status", "--porcelain"])).stdout.trim() !== "";
          if (!dirty) await git(worktree, ["checkout", "--quiet", "--detach", headSha]);
        }
      }
      const baseSha = (await git(worktree, ["merge-base", headSha, `refs/remotes/${remote}/${baseRefName}`])).stdout.trim();
      return { worktree, headSha, baseSha };
    },
    async git_files({ worktree, baseSha, headSha }) {
      return { files: await listFiles(worktree, baseSha, headSha) };
    },
    async git_patch({ worktree, baseSha, headSha, path: filePath, oldPath }) {
      const paths = oldPath !== null && oldPath !== filePath ? [oldPath, filePath] : [filePath];
      const result = await git(worktree, ["diff", "-M", "--no-color", "--no-ext-diff", baseSha, headSha, "--", ...paths]);
      return { patch: result.stdout };
    },
    async git_show({ worktree, sha, path: filePath }) {
      return showFile(worktree, sha, filePath);
    },
    async git_commit({ worktree, sha }) {
      const result = await git(worktree, ["show", "-s", "--format=%H%n%P%n%an%n%aI%n%s%n%b", sha]);
      const [full = sha, parents = "", author = "", date = "", title = "", ...body] = result.stdout.split("\n");
      return { sha: full.trim(), parents: parents.trim() === "" ? [] : parents.trim().split(/\s+/), author, date, title, body: body.join("\n").trim() };
    },
    async gh_pr({ owner, repo, number }) {
      return ghPr(owner, repo, number);
    },
    async branch_worktree({ repoPath, branch, headOwner, headRepo, baseOwner, baseRepo, worktreesDir, key }) {
      const remotes = (await git(repoPath, ["remote", "-v"])).stdout.split("\n").map((l) => l.split(/\s+/));
      const remoteFor = (owner: string, repo: string) =>
        remotes.find(([, url]) => url !== undefined && url.toLowerCase().replace(/\.git$/, "").endsWith(`${owner}/${repo}`.toLowerCase()))?.[0];
      const remote = remoteFor(headOwner, headRepo);
      if (remote === undefined) throw new Error(`no git remote in ${repoPath} points at ${headOwner}/${headRepo}; add one to let the author's agent push`);
      const baseRemote = remoteFor(baseOwner, baseRepo) ?? remote;
      // An existing worktree on the branch is the author's own; use it as is.
      const listed = (await git(repoPath, ["worktree", "list", "--porcelain"])).stdout.split("\n\n");
      for (const block of listed) {
        if (block.split("\n").includes(`branch refs/heads/${branch}`)) {
          const worktree = block.split("\n").find((l) => l.startsWith("worktree "))?.slice("worktree ".length);
          if (worktree) return { worktree, remote, baseRemote, created: false };
        }
      }
      await git(repoPath, ["fetch", "--quiet", remote, `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`]);
      const dir = worktreesDir === "" ? path.join(homedir(), ".review-desk", "worktrees") : worktreesDir;
      const worktree = path.join(dir, `${key}__branch`);
      const hasLocal = (await git(repoPath, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], true)).code === 0;
      if (hasLocal) await git(repoPath, ["worktree", "add", "--quiet", worktree, branch]);
      else await git(repoPath, ["worktree", "add", "--quiet", "-b", branch, worktree, `${remote}/${branch}`]);
      await git(worktree, ["branch", "--set-upstream-to", `${remote}/${branch}`]);
      return { worktree, remote, baseRemote, created: true };
    },
    async review_group_dir({ worktree, group, number }) {
      // bb folds threads into a sidebar folder only when they share an environment
      // that is a git worktree, so the folder is a worktree of a tiny local repo
      // (one empty commit) that links each PR worktree as pr-<number>.
      const root = path.dirname(worktree);
      const dir = path.join(root, group);
      if (!existsSync(path.join(dir, ".git"))) {
        const repo = path.join(root, ".groups", group);
        if (!existsSync(path.join(repo, ".git"))) {
          mkdirSync(repo, { recursive: true });
          await git(repo, ["init", "--quiet", "--initial-branch=main"]);
          await git(repo, ["-c", "user.email=review-desk@localhost", "-c", "user.name=Review Desk", "commit", "--quiet", "--allow-empty", "-m", "Review Desk: PR worktrees"]);
          writeFileSync(path.join(repo, ".git", "info", "exclude"), "pr-*\n");
        }
        // A plain folder left at this path (links only) is replaced by the worktree.
        if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
        await git(repo, ["worktree", "prune"]);
        await git(repo, ["worktree", "add", "--quiet", "--detach", dir, "main"]);
      }
      const link = path.join(dir, `pr-${number}`);
      const target = path.relative(dir, worktree);
      let current: string | null = null;
      try {
        current = lstatSync(link).isSymbolicLink() ? readlinkSync(link) : null;
      } catch {
        current = null;
      }
      if (current !== target) {
        rmSync(link, { force: true });
        symlinkSync(target, link);
      }
      return { path: dir };
    },
    async repo_remote_for({ repoPath, owner, repo }) {
      return { remote: await remoteFor(repoPath, owner, repo) };
    },
    async diffmap_prepare(_input, context) {
      const t = await ensureToolkit(context.experimental_paths.dataDir);
      return { assets: listTree(t.dist) };
    },
    async diffmap_asset({ path: relative }, context) {
      const t = toolkitPaths(context.experimental_paths.dataDir);
      const file = path.resolve(t.dist, relative);
      if (!file.startsWith(t.dist + path.sep) || !existsSync(file)) throw new Error(`no viewer file ${relative}`);
      return { base64: readFileSync(file).toString("base64") };
    },
    async diffmap_gist({ worktree, markdown, label, htmlUrl }, context) {
      const t = await ensureToolkit(context.experimental_paths.dataDir);
      const dir = mkdtempSync(path.join(tmpdir(), "review-desk-diffmap-"));
      try {
        const spec = path.join(dir, "walkthrough.md");
        const out = path.join(dir, "gist.json");
        writeFileSync(spec, markdown);
        await run(path.join(t.repo, "node_modules", ".bin", "tsx"), [t.script, worktree, spec, out, path.join(t.repo, "src"), label, htmlUrl], { cwd: t.root });
        return { json: readFileSync(out, "utf8") };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    async gh_viewer() {
      const result = await run("gh", ["api", "user", "--jq", ".login"]);
      return { login: result.stdout.trim() };
    },
    async gh_threads({ owner, repo, number }) {
      return { threads: await ghThreads(owner, repo, number) };
    },
    async gh_conversation({ owner, repo, number }) {
      const [comments, reviews] = await Promise.all([
        run("gh", ["api", `repos/${owner}/${repo}/issues/${number}/comments?per_page=100`]),
        run("gh", ["api", `repos/${owner}/${repo}/pulls/${number}/reviews?per_page=100`]),
      ]);
      type IssueComment = { id: number; user: { login: string } | null; body: string; created_at: string; html_url: string };
      type Review = { id: number; user: { login: string } | null; state: string; body: string; submitted_at: string | null; html_url: string };
      return {
        comments: ghJson<IssueComment[]>(comments.stdout).map((c) => ({ id: c.id, author: c.user?.login ?? "ghost", body: c.body ?? "", createdAt: c.created_at, url: c.html_url })),
        reviews: ghJson<Review[]>(reviews.stdout).filter((r) => r.state !== "PENDING").map((r) => ({ id: r.id, author: r.user?.login ?? "ghost", state: r.state, body: r.body ?? "", submittedAt: r.submitted_at, url: r.html_url })),
      };
    },
    async gh_submit_review({ owner, repo, number, commitId, event, body, comments }) {
      const payload = {
        commit_id: commitId,
        event,
        body,
        comments: comments.map((c) => ({
          path: c.path,
          line: c.line,
          side: c.side,
          body: c.body,
          ...(c.startLine !== null && c.startLine < c.line ? { start_line: c.startLine, start_side: c.side } : {}),
        })),
      };
      const result = await run("gh", ["api", "-X", "POST", `repos/${owner}/${repo}/pulls/${number}/reviews`, "--input", "-"], { input: JSON.stringify(payload) });
      const parsed = ghJson<{ html_url?: string; id?: number }>(result.stdout);
      return { url: parsed.html_url ?? null, id: parsed.id ?? null };
    },
    async gh_comment({ owner, repo, number, body }) {
      const result = await run("gh", ["api", "-X", "POST", `repos/${owner}/${repo}/issues/${number}/comments`, "--input", "-"], { input: JSON.stringify({ body }) });
      return { url: ghJson<{ html_url?: string }>(result.stdout).html_url ?? null };
    },
    async gh_reply({ owner, repo, number, commentId, body }) {
      await run("gh", ["api", "-X", "POST", `repos/${owner}/${repo}/pulls/${number}/comments/${commentId}/replies`, "--input", "-"], { input: JSON.stringify({ body }) });
      return { ok: true as const };
    },
    async gh_resolve({ threadId, resolve }) {
      const mutation = resolve
        ? `mutation($id: ID!) { resolveReviewThread(input: { threadId: $id }) { thread { isResolved } } }`
        : `mutation($id: ID!) { unresolveReviewThread(input: { threadId: $id }) { thread { isResolved } } }`;
      await run("gh", ["api", "graphql", "-f", `query=${mutation}`, "-F", `id=${threadId}`]);
      return { ok: true as const };
    },
  },
});

// Keep statSync referenced for environments where bundlers prune unused imports aggressively.
void statSync;
