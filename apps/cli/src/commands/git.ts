/** Full Git workflow for any app (ADR-0042): status, diff, log, stage, commit, branches, sync, stash, tags, remotes, clone. */
import path from "node:path";
import type { GitStatus } from "@selfhost/contracts";
import { parseIntOption, parseOptions, UsageError } from "../core/args.js";
import type { CliContext } from "../core/context.js";
import { formatKeyValue, formatRelativeTime, formatTable } from "../core/format.js";
import { resolveApp } from "../core/resolve.js";

function printGitStatus(ctx: CliContext, s: GitStatus): void {
  if (!s.available) {
    ctx.out.log("Git is not installed on the daemon's computer.");
    return;
  }
  if (!s.repo) {
    ctx.out.log(
      'This app folder is not a Git repository. Run "selfhost git init <app>" to create one.',
    );
    return;
  }
  const tracking = s.upstream
    ? `${s.upstream}${s.ahead || s.behind ? ` (ahead ${s.ahead}, behind ${s.behind})` : ""}`
    : "none";
  const pairs: [string, string][] = [
    ["Branch", s.branch ?? `(detached at ${s.head ?? "HEAD"})`],
    ["Upstream", tracking],
  ];
  if (s.operation) pairs.push(["Operation", ctx.style.yellow(`${s.operation} in progress`)]);
  if (s.identity) pairs.push(["Identity", `${s.identity.name} <${s.identity.email}>`]);
  if (s.remotes.length > 0) {
    pairs.push(["Remotes", s.remotes.map((r) => `${r.name} (${r.url})`).join(", ")]);
  }
  for (const line of formatKeyValue(pairs, ctx.style)) ctx.out.log(line);

  if (s.files.length === 0) {
    ctx.out.log("");
    ctx.out.log(ctx.style.green("Working tree clean."));
    return;
  }

  ctx.out.log("");
  const rows = s.files.map((f) => [
    f.conflicted ? ctx.style.red("CONFLICT") : f.staged ? ctx.style.green(f.staged) : "—",
    f.unstaged ? ctx.style.yellow(f.unstaged) : "—",
    f.from ? `${f.from} -> ${f.path}` : f.path,
  ]);
  for (const line of formatTable(["STAGED", "UNSTAGED", "PATH"], rows, ctx.style)) {
    ctx.out.log(line);
  }
}

/** `selfhost git <subcommand> ...` */
export async function runGitCommand(ctx: CliContext, argv: readonly string[]): Promise<number> {
  const [sub, ...rest] = argv;
  if (!sub) {
    throw new UsageError(
      "Usage: selfhost git <status|diff|log|init|stage|unstage|discard|commit|identity|branches|checkout|branch-delete|fetch|pull|push|abort|stash|tag|remote|clone> ...",
    );
  }

  switch (sub) {
    case "status": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const appQuery = positionals[0];
      if (!appQuery) throw new UsageError("Usage: selfhost git status <app>");
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const status = await client.git.status({ id: service.id });
      if (ctx.printJson(status)) return 0;
      printGitStatus(ctx, status);
      return 0;
    }

    case "diff": {
      const { options, positionals } = parseOptions(rest, {
        staged: { type: "boolean" },
        service: { type: "string", short: "s" },
      });
      const [appQuery, filePath] = positionals;
      if (!appQuery || !filePath) {
        throw new UsageError("Usage: selfhost git diff <app> <path> [--staged]");
      }
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const res = await client.git.diff({
        id: service.id,
        path: filePath,
        staged: options.staged ?? false,
      });
      if (ctx.printJson(res)) return 0;
      if (res.binary) {
        ctx.out.log(`Binary file ${res.path}`);
        return 0;
      }
      if (!res.diff) {
        ctx.out.log("No diff.");
        return 0;
      }
      for (const line of res.diff.split("\n")) {
        if (line.startsWith("+") && !line.startsWith("+++")) ctx.out.log(ctx.style.green(line));
        else if (line.startsWith("-") && !line.startsWith("---")) ctx.out.log(ctx.style.red(line));
        else if (line.startsWith("@@")) ctx.out.log(ctx.style.cyan(line));
        else ctx.out.log(line);
      }
      if (res.truncated) ctx.out.log(ctx.style.dim("(diff truncated)"));
      return 0;
    }

    case "log": {
      const { options, positionals } = parseOptions(rest, {
        limit: { type: "string", short: "n" },
        skip: { type: "string" },
        service: { type: "string", short: "s" },
      });
      const appQuery = positionals[0];
      if (!appQuery)
        throw new UsageError("Usage: selfhost git log <app> [--limit <n>] [--skip <n>]");
      const limit = parseIntOption(options.limit, "--limit", { min: 1, max: 200 }) ?? 30;
      const skip = parseIntOption(options.skip, "--skip", { min: 0 }) ?? 0;
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const res = await client.git.log({ id: service.id, limit, skip });
      if (ctx.printJson(res)) return 0;
      if (res.commits.length === 0) {
        ctx.out.log("No commits yet.");
        return 0;
      }
      const rows = res.commits.map((c) => [
        ctx.style.yellow(c.short),
        c.refs.length > 0 ? `${ctx.style.cyan(`(${c.refs.join(", ")})`)} ${c.subject}` : c.subject,
        c.author,
        formatRelativeTime(c.at),
      ]);
      for (const line of formatTable(["COMMIT", "SUBJECT", "AUTHOR", "WHEN"], rows, ctx.style)) {
        ctx.out.log(line);
      }
      return 0;
    }

    case "init": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const appQuery = positionals[0];
      if (!appQuery) throw new UsageError("Usage: selfhost git init <app>");
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const status = await client.git.init({ id: service.id });
      if (ctx.printJson(status)) return 0;
      ctx.out.log(
        `${ctx.style.green("✓")} Initialized Git repository on branch ${status.branch ?? "main"}.`,
      );
      return 0;
    }

    case "stage":
    case "add": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const [appQuery, ...paths] = positionals;
      if (!appQuery) throw new UsageError("Usage: selfhost git stage <app> [paths...]");
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const status = await client.git.stage({ id: service.id, paths });
      if (ctx.printJson(status)) return 0;
      ctx.out.log(
        `${ctx.style.green("✓")} Staged ${paths.length > 0 ? paths.join(", ") : "all changes"}.`,
      );
      return 0;
    }

    case "unstage": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const [appQuery, ...paths] = positionals;
      if (!appQuery) throw new UsageError("Usage: selfhost git unstage <app> [paths...]");
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const status = await client.git.unstage({ id: service.id, paths });
      if (ctx.printJson(status)) return 0;
      ctx.out.log(
        `${ctx.style.green("✓")} Unstaged ${paths.length > 0 ? paths.join(", ") : "all changes"}.`,
      );
      return 0;
    }

    case "discard": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const [appQuery, ...paths] = positionals;
      if (!appQuery || paths.length === 0) {
        throw new UsageError("Usage: selfhost git discard <app> <path> [paths...]");
      }
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const status = await client.git.discard({ id: service.id, paths });
      if (ctx.printJson(status)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Discarded changes in ${paths.join(", ")}.`);
      return 0;
    }

    case "commit": {
      const { options, positionals } = parseOptions(rest, {
        message: { type: "string", short: "m" },
        amend: { type: "boolean" },
        service: { type: "string", short: "s" },
      });
      const appQuery = positionals[0];
      if (!appQuery || !options.message) {
        throw new UsageError('Usage: selfhost git commit <app> -m "<message>" [--amend]');
      }
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const res = await client.git.commit({
        id: service.id,
        message: options.message,
        amend: options.amend ?? false,
      });
      if (ctx.printJson(res)) return 0;
      ctx.out.log(
        `${ctx.style.green("✓")} Committed ${ctx.style.yellow(res.commit.short)}: ${res.commit.subject}`,
      );
      return 0;
    }

    case "identity": {
      const { options, positionals } = parseOptions(rest, {
        name: { type: "string", short: "n" },
        email: { type: "string", short: "e" },
        service: { type: "string", short: "s" },
      });
      const appQuery = positionals[0];
      if (!appQuery || !options.name || !options.email) {
        throw new UsageError("Usage: selfhost git identity <app> --name <name> --email <email>");
      }
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const status = await client.git.setIdentity({
        id: service.id,
        name: options.name,
        email: options.email,
      });
      if (ctx.printJson(status)) return 0;
      ctx.out.log(
        `${ctx.style.green("✓")} Set repository identity to ${options.name} <${options.email}>.`,
      );
      return 0;
    }

    case "branches": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const appQuery = positionals[0];
      if (!appQuery) throw new UsageError("Usage: selfhost git branches <app>");
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const res = await client.git.branches({ id: service.id });
      if (ctx.printJson(res)) return 0;
      const rows = res.local.map((b) => [
        b.name === res.current ? ctx.style.green("*") : " ",
        b.name,
        b.upstream ?? "—",
        b.ahead || b.behind ? `+${b.ahead} -${b.behind}` : "—",
        formatRelativeTime(b.at),
      ]);
      for (const line of formatTable(
        ["", "BRANCH", "UPSTREAM", "SYNC", "UPDATED"],
        rows,
        ctx.style,
      )) {
        ctx.out.log(line);
      }
      if (res.remote.length > 0) {
        ctx.out.log("");
        ctx.out.log(ctx.style.dim(`Remote branches: ${res.remote.join(", ")}`));
      }
      return 0;
    }

    case "checkout":
    case "switch": {
      const { options, positionals } = parseOptions(rest, {
        create: { type: "boolean", short: "b" },
        from: { type: "string" },
        service: { type: "string", short: "s" },
      });
      const [appQuery, branch] = positionals;
      if (!appQuery || !branch) {
        throw new UsageError(
          "Usage: selfhost git checkout <app> <branch> [-b|--create] [--from <ref>]",
        );
      }
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const status = await client.git.checkout({
        id: service.id,
        branch,
        create: options.create ?? false,
        ...(options.from ? { from: options.from } : {}),
      });
      if (ctx.printJson(status)) return 0;
      ctx.out.log(
        `${ctx.style.green("✓")} Switched to branch ${ctx.style.bold(status.branch ?? branch)}.`,
      );
      return 0;
    }

    case "branch-delete": {
      const { options, positionals } = parseOptions(rest, {
        force: { type: "boolean", short: "D" },
        service: { type: "string", short: "s" },
      });
      const [appQuery, branch] = positionals;
      if (!appQuery || !branch) {
        throw new UsageError("Usage: selfhost git branch-delete <app> <branch> [--force]");
      }
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const res = await client.git.deleteBranch({
        id: service.id,
        branch,
        force: options.force ?? false,
      });
      if (ctx.printJson(res)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Deleted branch ${branch}.`);
      return 0;
    }

    case "fetch":
    case "pull":
    case "push": {
      const { options, positionals } = parseOptions(rest, {
        remote: { type: "string" },
        service: { type: "string", short: "s" },
      });
      const appQuery = positionals[0];
      if (!appQuery) throw new UsageError(`Usage: selfhost git ${sub} <app>`);
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const res =
        sub === "fetch"
          ? await client.git.fetch({ id: service.id })
          : sub === "pull"
            ? await client.git.pull({ id: service.id })
            : await client.git.push({
                id: service.id,
                ...(options.remote ? { remote: options.remote } : {}),
              });
      if (ctx.printJson(res)) return 0;
      if (res.output.trim()) ctx.out.log(res.output.trimEnd());
      else ctx.out.log(`${ctx.style.green("✓")} Git ${sub} completed.`);
      return 0;
    }

    case "abort": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const appQuery = positionals[0];
      if (!appQuery) throw new UsageError("Usage: selfhost git abort <app>");
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const status = await client.git.abort({ id: service.id });
      if (ctx.printJson(status)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Aborted in-progress Git operation.`);
      return 0;
    }

    case "stash":
      return runGitStash(ctx, rest);

    case "tag":
      return runGitTag(ctx, rest);

    case "remote": {
      const [action, ...remoteRest] = rest;
      if (action !== "add") {
        throw new UsageError("Usage: selfhost git remote add <app> <name> <url>");
      }
      const { options, positionals } = parseOptions(remoteRest, {
        service: { type: "string", short: "s" },
      });
      const [appQuery, name, url] = positionals;
      if (!appQuery || !name || !url) {
        throw new UsageError("Usage: selfhost git remote add <app> <name> <url>");
      }
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const status = await client.git.addRemote({ id: service.id, name, url });
      if (ctx.printJson(status)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Added remote ${name} -> ${url}.`);
      return 0;
    }

    case "clone": {
      const [url, rawPath] = rest;
      if (!url || !rawPath) throw new UsageError("Usage: selfhost git clone <url> <path>");
      const { workspace, client } = await ctx.target();
      const targetPath = workspace?.kind === "remote" ? rawPath : path.resolve(rawPath);
      const res = await client.git.clone({ url, path: targetPath });
      if (ctx.printJson(res)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Cloned into ${res.path}.`);
      return 0;
    }

    default:
      throw new UsageError(`Unknown git subcommand "${sub}".`);
  }
}

async function runGitStash(ctx: CliContext, argv: readonly string[]): Promise<number> {
  const [action, ...rest] = argv;
  if (!action) {
    throw new UsageError("Usage: selfhost git stash <list|save|apply|pop|drop|diff> <app> [...]");
  }
  const { options, positionals } = parseOptions(rest, {
    message: { type: "string", short: "m" },
    "include-untracked": { type: "boolean", short: "u" },
    service: { type: "string", short: "s" },
  });
  const [appQuery, hash] = positionals;
  if (!appQuery) throw new UsageError(`Usage: selfhost git stash ${action} <app> [...]`);
  const client = await ctx.client();
  const { service } = await resolveApp(client, appQuery, options.service);

  switch (action) {
    case "list":
    case "ls": {
      const res = await client.git.stashes({ id: service.id });
      if (ctx.printJson(res)) return 0;
      if (res.stashes.length === 0) {
        ctx.out.log("No stashes.");
        return 0;
      }
      const rows = res.stashes.map((s) => [
        `stash@{${s.index}}`,
        s.hash.slice(0, 8),
        s.branch ?? "—",
        formatRelativeTime(s.at),
        s.message,
      ]);
      for (const line of formatTable(
        ["REF", "HASH", "BRANCH", "WHEN", "MESSAGE"],
        rows,
        ctx.style,
      )) {
        ctx.out.log(line);
      }
      return 0;
    }

    case "save":
    case "push": {
      const status = await client.git.stash({
        id: service.id,
        ...(options.message ? { message: options.message } : {}),
        includeUntracked: options["include-untracked"] ?? false,
      });
      if (ctx.printJson(status)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Saved changes to stash.`);
      return 0;
    }

    case "apply":
    case "pop": {
      let targetHash = hash;
      if (!targetHash) {
        const list = await client.git.stashes({ id: service.id });
        targetHash = list.stashes[0]?.hash;
        if (!targetHash) throw new UsageError("No stashes to apply.");
      }
      const res = await client.git.stashApply({
        id: service.id,
        hash: targetHash,
        pop: action === "pop",
      });
      if (ctx.printJson(res)) return res.conflicted ? 1 : 0;
      if (res.conflicted) {
        ctx.out.error("Stash applied with merge conflicts. Resolve them and check git status.");
        return 1;
      }
      ctx.out.log(`${ctx.style.green("✓")} ${action === "pop" ? "Popped" : "Applied"} stash.`);
      return 0;
    }

    case "drop": {
      if (!hash) throw new UsageError("Usage: selfhost git stash drop <app> <stash-hash>");
      const res = await client.git.stashDrop({ id: service.id, hash });
      if (ctx.printJson(res)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Dropped stash.`);
      return 0;
    }

    case "diff": {
      if (!hash) throw new UsageError("Usage: selfhost git stash diff <app> <stash-hash>");
      const res = await client.git.stashDiff({ id: service.id, hash });
      if (ctx.printJson(res)) return 0;
      ctx.out.log(res.diff || "No diff.");
      return 0;
    }

    default:
      throw new UsageError(
        `Unknown stash action "${action}". Use: list, save, apply, pop, drop, diff.`,
      );
  }
}

async function runGitTag(ctx: CliContext, argv: readonly string[]): Promise<number> {
  const [action, ...rest] = argv;
  if (!action) {
    throw new UsageError("Usage: selfhost git tag <list|create|delete|push> <app> [...]");
  }
  const { options, positionals } = parseOptions(rest, {
    message: { type: "string", short: "m" },
    commit: { type: "string" },
    remote: { type: "string" },
    service: { type: "string", short: "s" },
  });
  const [appQuery, tagName] = positionals;
  if (!appQuery) throw new UsageError(`Usage: selfhost git tag ${action} <app> [...]`);
  const client = await ctx.client();
  const { service } = await resolveApp(client, appQuery, options.service);

  switch (action) {
    case "list":
    case "ls": {
      const res = await client.git.tags({ id: service.id });
      if (ctx.printJson(res)) return 0;
      if (res.tags.length === 0) {
        ctx.out.log("No tags.");
        return 0;
      }
      const rows = res.tags.map((t) => [
        t.name,
        t.short,
        t.annotated ? "annotated" : "lightweight",
        formatRelativeTime(t.at),
        t.message ?? t.subject,
      ]);
      for (const line of formatTable(
        ["TAG", "COMMIT", "KIND", "WHEN", "MESSAGE"],
        rows,
        ctx.style,
      )) {
        ctx.out.log(line);
      }
      return 0;
    }

    case "create":
    case "add": {
      if (!tagName) {
        throw new UsageError(
          "Usage: selfhost git tag create <app> <tag-name> [--commit <hash>] [-m <message>]",
        );
      }
      const res = await client.git.createTag({
        id: service.id,
        name: tagName,
        ...(options.commit ? { commit: options.commit } : {}),
        ...(options.message ? { message: options.message } : {}),
      });
      if (ctx.printJson(res)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Created tag ${tagName}.`);
      return 0;
    }

    case "delete":
    case "rm": {
      if (!tagName) throw new UsageError("Usage: selfhost git tag delete <app> <tag-name>");
      const res = await client.git.deleteTag({ id: service.id, name: tagName });
      if (ctx.printJson(res)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Deleted tag ${tagName}.`);
      return 0;
    }

    case "push": {
      const res = await client.git.pushTags({
        id: service.id,
        ...(tagName ? { name: tagName } : {}),
        ...(options.remote ? { remote: options.remote } : {}),
      });
      if (ctx.printJson(res)) return 0;
      ctx.out.log(res.output.trim() || `${ctx.style.green("✓")} Pushed tags.`);
      return 0;
    }

    default:
      throw new UsageError(`Unknown tag action "${action}". Use: list, create, delete, push.`);
  }
}
