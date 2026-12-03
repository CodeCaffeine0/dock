import fs from "node:fs/promises";
import path from "node:path";
import fg from "fast-glob";
import type { ToolContext, ToolDefinition } from "./types.js";
import { ToolError, argBool, argNumber, argString } from "./types.js";
import {
  assertPathAllowed,
  formatBytes,
  isInside,
  lineDiff,
  oneLine,
  resolveToolPath,
  truncate,
} from "../util.js";

async function guard(target: string, ctx: ToolContext): Promise<string> {
  await assertPathAllowed(target, {
    workspace: ctx.workspace,
    dataDir: ctx.dataDir,
    sandbox: ctx.config.sandbox,
  });
  return target;
}

function rel(target: string, ctx: ToolContext): string {
  const r = path.relative(ctx.workspace, target);
  return r === "" ? "." : r;
}

const IGNORE = ["**/node_modules/**", "**/.git/**", "**/dist/**", "**/.next/**", "**/.cache/**"];

const readFile: ToolDefinition = {
  name: "read_file",
  description:
    "Read a text file. Returns numbered lines. Use offset/limit for big files. Line numbers are for reference only — never include them in edit_file.",
  risk: "low",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "File path, absolute or relative to the workspace." },
      offset: { type: "number", description: "1-based first line (default 1)." },
      limit: { type: "number", description: "Max lines to return (default 2000, max 5000)." },
    },
    required: ["path"],
  },
  async run(args, ctx) {
    const target = await guard(resolveToolPath(argString(args, "path", { required: true }), ctx.workspace), ctx);
    const stat = await fs.stat(target).catch(() => null);
    if (!stat) throw new ToolError(`File not found: ${target}`);
    if (stat.isDirectory()) throw new ToolError("That is a directory — use list_dir.");
    if (stat.size > 8 * 1024 * 1024) throw new ToolError(`File is too large (${formatBytes(stat.size)}). Read it in parts with a shell command instead.`);
    const buf = await fs.readFile(target);
    if (buf.includes(0)) throw new ToolError("That looks like a binary file, so I did not read it.");
    const text = buf.toString("utf8");
    const lines = text.split(/\r?\n/);
    const offset = Math.max(1, Math.floor(argNumber(args, "offset", { default: 1 })));
    const limit = Math.min(5000, Math.max(1, Math.floor(argNumber(args, "limit", { default: 2000 }))));
    const slice = lines.slice(offset - 1, offset - 1 + limit);
    const width = String(offset + slice.length - 1).length;
    const numbered = slice.map((line, i) => `${String(offset + i).padStart(width)}| ${line}`).join("\n");
    const truncated = offset - 1 + limit < lines.length;
    const header = `${rel(target, ctx)} · ${lines.length} lines · ${formatBytes(stat.size)}`;
    return {
      content: `${header}\n\n${truncate(numbered, 60_000)}${truncated ? `\n\n… more lines available (start at ${offset + limit}).` : ""}`,
      summary: `${rel(target, ctx)}${slice.length !== lines.length ? ` (lines ${offset}–${offset + slice.length - 1})` : ""}`,
      truncated,
    };
  },
};

const writeFile: ToolDefinition = {
  name: "write_file",
  description:
    "Create or overwrite a file with full content. Prefer edit_file for small changes to existing files. Parent folders are created automatically.",
  risk: "medium",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "File path." },
      content: { type: "string", description: "The complete new file content." },
    },
    required: ["path", "content"],
  },
  async run(args, ctx) {
    const target = await guard(resolveToolPath(argString(args, "path", { required: true }), ctx.workspace), ctx);
    if (typeof args.content !== "string") throw new ToolError('Missing required string argument "content".');
    const content = args.content;
    const before = await fs.readFile(target, "utf8").catch(() => undefined);
    if (before === content) {
      return { content: `${rel(target, ctx)} is already up to date.`, summary: "No changes" };
    }
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content, "utf8");
    const diff = before === undefined ? undefined : lineDiff(before, content);
    const lines = content.split(/\r?\n/).length;
    return {
      content: `Wrote ${formatBytes(Buffer.byteLength(content))} to ${rel(target, ctx)} (${lines} lines).${diff ? `\n\n${diff}` : ""}`,
      summary: `${before === undefined ? "Created" : "Updated"} ${rel(target, ctx)}`,
      diff,
    };
  },
};

const editFile: ToolDefinition = {
  name: "edit_file",
  description:
    "Replace an exact string in a file. old_string must match exactly and be unique unless replace_all is true. Include surrounding context to make it unique.",
  risk: "medium",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "File path." },
      old_string: { type: "string", description: "Exact text to replace, including indentation." },
      new_string: { type: "string", description: "Replacement text." },
      replace_all: { type: "boolean", description: "Replace every occurrence (default false)." },
    },
    required: ["path", "old_string", "new_string"],
  },
  async run(args, ctx) {
    const target = await guard(resolveToolPath(argString(args, "path", { required: true }), ctx.workspace), ctx);
    const oldString = argString(args, "old_string", { required: true });
    const newString = typeof args.new_string === "string" ? args.new_string : argString(args, "new_string", { required: true });
    if (oldString === newString) throw new ToolError("old_string and new_string are identical.");
    const before = await fs.readFile(target, "utf8").catch(() => {
      throw new ToolError(`File not found: ${target}`);
    });
    const count = before.split(oldString).length - 1;
    if (count === 0) {
      throw new ToolError(
        "old_string was not found. Read the file again and copy the exact text, including whitespace.",
      );
    }
    const replaceAll = argBool(args, "replace_all");
    if (count > 1 && !replaceAll) {
      throw new ToolError(
        `old_string appears ${count} times. Add more surrounding context to make it unique, or set replace_all to true.`,
      );
    }
    const after = replaceAll ? before.split(oldString).join(newString) : before.replace(oldString, newString);
    await fs.writeFile(target, after, "utf8");
    const diff = lineDiff(before, after);
    return {
      content: `Updated ${rel(target, ctx)}${count > 1 ? ` (${count} replacements)` : ""}.\n\n${diff}`,
      summary: `Edited ${rel(target, ctx)}`,
      diff,
    };
  },
};

const listDir: ToolDefinition = {
  name: "list_dir",
  description: "List the contents of a directory with types and sizes. Defaults to the workspace root.",
  risk: "low",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "Directory path (default: workspace root)." },
    },
  },
  async run(args, ctx) {
    const target = await guard(resolveToolPath(argString(args, "path", { default: ctx.workspace }), ctx.workspace), ctx);
    const stat = await fs.stat(target).catch(() => null);
    if (!stat) throw new ToolError(`Directory not found: ${target}`);
    if (!stat.isDirectory()) throw new ToolError("That is a file — use read_file.");
    const entries = await fs.readdir(target, { withFileTypes: true });
    const rows: { dir: boolean; text: string }[] = [];
    for (const entry of entries.slice(0, 500)) {
      const full = path.join(target, entry.name);
      let size = "";
      try {
        if (entry.isFile()) size = formatBytes((await fs.stat(full)).size);
      } catch {}
      const isDir = entry.isDirectory();
      rows.push({
        dir: isDir,
        text: `${isDir ? "d" : entry.isSymbolicLink() ? "l" : "f"}  ${isDir ? entry.name + "/" : entry.name}${size ? `  ·  ${size}` : ""}`,
      });
    }
    rows.sort((a, b) => (a.dir === b.dir ? a.text.localeCompare(b.text) : a.dir ? -1 : 1));
    const header = `${rel(target, ctx)} · ${entries.length} ${entries.length === 1 ? "entry" : "entries"}`;
    return {
      content: `${header}\n\n${rows.map((r) => r.text).join("\n")}${entries.length > 500 ? "\n… (showing first 500)" : ""}`,
      summary: `${rel(target, ctx)} · ${entries.length} entries`,
    };
  },
};

const globTool: ToolDefinition = {
  name: "glob",
  description:
    "Find files by glob pattern (for example **/*.ts or src/**/*.tsx). Ignores node_modules, .git, dist and other build folders.",
  risk: "low",
  parameters: {
    type: "object",
    properties: {
      pattern: { type: "string", description: "Glob pattern relative to the search path." },
      path: { type: "string", description: "Directory to search (default: workspace root)." },
      max_results: { type: "number", description: "Max files to return (default 200)." },
    },
    required: ["pattern"],
  },
  async run(args, ctx) {
    const root = await guard(resolveToolPath(argString(args, "path", { default: ctx.workspace }), ctx.workspace), ctx);
    const pattern = argString(args, "pattern", { required: true }).replace(/\\/g, "/");
    const max = Math.min(1000, Math.max(1, Math.floor(argNumber(args, "max_results", { default: 200 }))));
    const matches = await fg(pattern, {
      cwd: root,
      dot: false,
      onlyFiles: true,
      followSymbolicLinks: false,
      ignore: IGNORE,
      absolute: false,
    });
    const limited = matches.slice(0, max);
    if (!limited.length) return { content: `No files matched ${pattern} in ${rel(root, ctx)}.`, summary: "No matches" };
    return {
      content: `${limited.length}${matches.length > max ? ` of ${matches.length}` : ""} files in ${rel(root, ctx)}:\n${limited.join("\n")}`,
      summary: `${limited.length} files matched`,
      truncated: matches.length > max,
    };
  },
};

const grep: ToolDefinition = {
  name: "grep",
  description:
    "Search file contents with a JavaScript regular expression. Returns file, line number and matching line. Case-insensitive by default.",
  risk: "low",
  parameters: {
    type: "object",
    properties: {
      pattern: { type: "string", description: "Regular expression to search for." },
      path: { type: "string", description: "Directory to search (default: workspace root)." },
      include: { type: "string", description: "Glob filter, e.g. **/*.ts (default **/*)." },
      case_sensitive: { type: "boolean", description: "Case-sensitive search (default false)." },
      max_results: { type: "number", description: "Max matching lines (default 80)." },
    },
    required: ["pattern"],
  },
  async run(args, ctx) {
    const root = await guard(resolveToolPath(argString(args, "path", { default: ctx.workspace }), ctx.workspace), ctx);
    const source = argString(args, "pattern", { required: true });
    let re: RegExp;
    try {
      re = new RegExp(source, argBool(args, "case_sensitive") ? "" : "i");
    } catch (err) {
      throw new ToolError(`Invalid regular expression: ${(err as Error).message}`);
    }
    const include = argString(args, "include", { default: "**/*" }).replace(/\\/g, "/");
    const max = Math.min(300, Math.max(1, Math.floor(argNumber(args, "max_results", { default: 80 }))));
    const files = await fg(include, {
      cwd: root,
      onlyFiles: true,
      dot: false,
      followSymbolicLinks: false,
      ignore: IGNORE,
      absolute: true,
    });
    const hits: string[] = [];
    let scanned = 0;
    for (const file of files.slice(0, 4000)) {
      let stat;
      try {
        stat = await fs.stat(file);
      } catch {
        continue;
      }
      if (stat.size > 1024 * 1024) continue;
      let text: string;
      try {
        const buf = await fs.readFile(file);
        if (buf.includes(0)) continue;
        text = buf.toString("utf8");
      } catch {
        continue;
      }
      scanned++;
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (re.test(lines[i])) {
          hits.push(`${path.relative(root, file)}:${i + 1}: ${oneLine(lines[i], 240)}`);
          if (hits.length >= max) break;
        }
      }
      if (hits.length >= max) break;
    }
    if (!hits.length) {
      return { content: `No matches for /${source}/ in ${scanned} files under ${rel(root, ctx)}.`, summary: "No matches" };
    }
    return {
      content: `${hits.length}${hits.length >= max ? "+" : ""} matches across ${scanned} scanned files:\n${hits.join("\n")}`,
      summary: `${hits.length} matches`,
      truncated: hits.length >= max,
    };
  },
};

const makeDir: ToolDefinition = {
  name: "make_dir",
  description: "Create a directory (and any missing parents).",
  risk: "medium",
  parameters: {
    type: "object",
    properties: { path: { type: "string", description: "Directory path." } },
    required: ["path"],
  },
  async run(args, ctx) {
    const target = await guard(resolveToolPath(argString(args, "path", { required: true }), ctx.workspace), ctx);
    await fs.mkdir(target, { recursive: true });
    return { content: `Created ${rel(target, ctx)}.`, summary: `Created ${rel(target, ctx)}` };
  },
};

const movePath: ToolDefinition = {
  name: "move_path",
  description: "Move or rename a file or directory. Refuses to overwrite unless overwrite is true.",
  risk: "high",
  parameters: {
    type: "object",
    properties: {
      from: { type: "string", description: "Source path." },
      to: { type: "string", description: "Destination path." },
      overwrite: { type: "boolean", description: "Replace the destination if it exists (default false)." },
    },
    required: ["from", "to"],
  },
  async run(args, ctx) {
    const from = await guard(resolveToolPath(argString(args, "from", { required: true }), ctx.workspace), ctx);
    const to = await guard(resolveToolPath(argString(args, "to", { required: true }), ctx.workspace), ctx);
    await fs.access(from).catch(() => {
      throw new ToolError(`Source not found: ${from}`);
    });
    const destExists = await fs.stat(to).then(() => true).catch(() => false);
    if (destExists && !argBool(args, "overwrite")) {
      throw new ToolError(`Destination already exists: ${to}. Set overwrite to true to replace it.`);
    }
    await fs.mkdir(path.dirname(to), { recursive: true });
    if (destExists) await fs.rm(to, { recursive: true, force: true });
    try {
      await fs.rename(from, to);
    } catch {
      await fs.cp(from, to, { recursive: true });
      await fs.rm(from, { recursive: true, force: true });
    }
    return { content: `Moved ${rel(from, ctx)} → ${rel(to, ctx)}.`, summary: `Moved to ${rel(to, ctx)}` };
  },
};

const deletePath: ToolDefinition = {
  name: "delete_path",
  description:
    "Permanently delete a file or directory. Requires recursive:true for non-empty folders. Cannot delete the workspace root.",
  risk: "high",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "Path to delete." },
      recursive: { type: "boolean", description: "Allow deleting a directory and its contents." },
    },
    required: ["path"],
  },
  async run(args, ctx) {
    const target = await guard(resolveToolPath(argString(args, "path", { required: true }), ctx.workspace), ctx);
    const resolved = path.resolve(target);
    if (resolved === path.resolve(ctx.workspace)) throw new ToolError("I will not delete the workspace root.");
    if (resolved === path.parse(resolved).root) throw new ToolError("I will not delete a drive root.");
    if (isInside(ctx.dataDir, resolved)) throw new ToolError("I will not delete dock's own data.");
    const stat = await fs.stat(target).catch(() => null);
    if (!stat) throw new ToolError(`Path not found: ${target}`);
    if (stat.isDirectory()) {
      const entries = await fs.readdir(target);
      if (entries.length && !argBool(args, "recursive")) {
        throw new ToolError("Directory is not empty. Set recursive to true if you really want to remove it.");
      }
    }
    await fs.rm(target, { recursive: stat.isDirectory(), force: true });
    return { content: `Deleted ${rel(target, ctx)}.`, summary: `Deleted ${rel(target, ctx)}` };
  },
};

export const fsTools: ToolDefinition[] = [
  readFile,
  writeFile,
  editFile,
  listDir,
  globTool,
  grep,
  makeDir,
  movePath,
  deletePath,
];
