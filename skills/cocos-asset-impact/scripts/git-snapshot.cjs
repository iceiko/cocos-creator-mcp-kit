"use strict";

const { execFile } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const { promisify } = require("node:util");
const { accepts, createIndex } = require("./impact.js");

const execute = promisify(execFile);
const maxBytes = 32 * 1024 * 1024;
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function utf8(buffer, label) {
    try { return decoder.decode(buffer); }
    catch { throw Error(`Invalid UTF-8 in ${label}.`); }
}

function records(buffer) {
    return utf8(buffer, "Git paths").split("\0").filter(Boolean);
}

function assetPath(name) {
    if (!name.startsWith("assets/") || /[\\:\x00-\x1f\x7f]/.test(name) ||
        name.split("/").some(part => !part || /[. ]$/.test(part))) {
        throw Error("Ambiguous Git asset path. Use a regular path under assets/.");
    }
    return name;
}

async function repository(project, job) {
    job?.throwIfCancelled?.();
    if (!project?.trim()) throw Error("Choose a Creator project in a Git working tree.");
    const root = path.resolve(project);
    const resolved = await fs.realpath(root).catch(() => null);
    if (!resolved) throw Error("Choose an existing project in a Git working tree.");
    if (path.relative(root, resolved)) throw Error("Choose the real project directory instead of a symbolic link.");

    // Keep Git attached to this worktree even when called from another repository's hook.
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
        /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|TEMP|TMP|TMPDIR|COMSPEC)$/i.test(key)));
    Object.assign(env, { LC_ALL: "C", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_ATTR_NOSYSTEM: "1", GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "", GIT_OPTIONAL_LOCKS: "0" });
    const prefix = ["-C", root, "--no-replace-objects", "--literal-pathspecs", "-c", "core.fsmonitor=false",
        "-c", "core.hooksPath=/dev/null", "-c", "core.untrackedCache=false"];

    async function git(args, input) {
        job?.throwIfCancelled?.();
        try {
            const proc = execute("git", [...prefix, ...args], { env, windowsHide: true, encoding: "buffer",
                maxBuffer: 2 * maxBytes, signal: job?.signal });
            // A missing executable or cancellation may close stdin before the process error arrives.
            proc.child.stdin?.on("error", () => {}).end(input);
            const { stdout, stderr } = await proc;
            if (args[0] === "rev-parse" && stderr.includes("ambiguous")) throw Error("Ambiguous Git ref.");
            return stdout;
        } catch (error) {
            job?.throwIfCancelled?.();
            if (error.code === "ENOENT") throw Error("Install Git and make it available on PATH.");
            if (error.stderr?.includes("not a git repository")) throw Error("Choose a project in a Git working tree.");
            if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") throw Error("Git output exceeded 64 MiB.");
            if (error.code === undefined) throw error;
            if (args[0] === "rev-parse") throw Error("Git commit unavailable. Check the ref and fetch the required history.");
            throw Error("Could not read the local Git snapshot. Check the repository and its available objects.");
        }
    }

    async function resolve(ref) {
        if (typeof ref !== "string" || !/^[\p{L}\p{N}_][\p{L}\p{N}\p{M}_./+-]*(?:[~^]\d*)*$/u.test(ref) || ref.includes("..")) {
            throw Error("Invalid Git ref. Use HEAD, a branch, a tag or a commit SHA.");
        }
        const sha = (await git(["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`])).toString().trim();
        if (!oid.test(sha)) throw Error("Expected a single Git commit.");
        return sha;
    }
    return { git, resolve, root };
}

// Bound the output buffered per process. Use object IDs so filenames never enter the batch protocol.
async function addBatch(git, batch, index, job) {
    const bytes = await git(["cat-file", "--batch"], batch.map(item => item.id + "\n").join(""));
    let offset = 0;
    for (const { id, name, size } of batch) {
        job?.throwIfCancelled?.();
        const header = `${id} blob ${size}\n`;
        if (bytes.toString("ascii", offset, offset + header.length) !== header) throw Error(`Missing Git blob for ${name}.`);
        offset += header.length;
        if (bytes[offset + size] !== 10) throw Error(`Incomplete Git blob for ${name}.`);
        const text = utf8(bytes.subarray(offset, offset + size), name);
        offset += size + 1;
        if (name === "package.json") {
            let pkg;
            try { pkg = JSON.parse(text.replace(/^\uFEFF/, "")); }
            catch { throw Error("Invalid package.json in the Git snapshot."); }
            if (pkg?.creator?.version !== "3.8.8") throw Error("Unsupported Git snapshot. Expected Creator 3.8.8 in package.json.");
        } else index.add(name, text);
    }
}

async function readSnapshot(project, ref, job) {
    const { git, resolve } = await repository(project, job);
    job?.setPhase?.("reading-git-snapshot");
    const sha = await resolve(ref);
    const tree = records(await git(["ls-tree", "-r", "-l", "-z", sha, "--", "package.json", "assets"]));
    const files = new Map();
    const paths = new Set();
    const index = createIndex();
    const documents = [];
    let manifest;
    for (const entry of tree) {
        const tab = entry.indexOf("\t");
        const [mode, type, id, length] = entry.slice(0, tab).split(/ +/);
        const name = entry.slice(tab + 1);
        if (mode !== "100644" && mode !== "100755") throw Error("Git snapshot contains a symbolic link or submodule.");
        if (tab < 0 || type !== "blob" || !oid.test(id) || !/^\d+$/.test(length)) throw Error("Invalid Git tree entry.");
        if (name !== "package.json") {
            const key = assetPath(name).normalize("NFC").toLowerCase();
            if (paths.has(key)) throw Error(`Ambiguous Git paths at ${name}.`);
            paths.add(key);
            files.set(name, id);
            if (!accepts(name)) continue;
        }
        const size = Number(length);
        if (size > maxBytes) throw Error(`${name} exceeds 32 MiB in the Git snapshot.`);
        if (name === "package.json") manifest = { name, id, size };
        else documents.push({ name, id, size });
    }
    if (!manifest) throw Error("Missing package.json in the Git snapshot. Check the project directory and ref.");
    let start = 0;
    documents.unshift(manifest);
    while (start < documents.length) {
        let end = start;
        let bytes = 0;
        while (end < documents.length && end - start < 8192 && bytes + documents[end].size <= maxBytes) {
            bytes += documents[end++].size;
        }
        await addBatch(git, documents.slice(start, end), index, job);
        start = end;
    }
    return { ref: sha, index, files };
}

// A working-tree diff may run clean filters, even when only pathnames are requested.
async function disableFilters(git) {
    const keys = records(await git(["config", "--list", "--name-only", "-z"]));
    const options = [];
    for (const key of new Set(keys)) {
        if (!/^filter\..*\.(?:clean|process|required)$/is.test(key)) continue;
        if (/[=\r\n]/.test(key)) throw Error("Unsupported Git filter name.");
        options.push("-c", `${key}=${key.endsWith(".required") ? "false" : ""}`);
    }
    return options;
}

async function changedAssets(project, baseSha, headSha, job) {
    const { git, resolve, root } = await repository(project, job);
    const refs = [await resolve(baseSha)];
    if (headSha) refs.push(await resolve(headSha));
    const filters = headSha ? [] : await disableFilters(git);
    const diff = records(await git([...filters, "diff", "--relative", "--raw", "-z", "--no-renames",
        "--no-ext-diff", "--no-textconv", "--ignore-submodules=all", ...refs, "--", "assets"]));
    const changed = new Set();
    for (let i = 0; i < diff.length; i += 2) {
        if (!/^:(?:100644|100755|000000) (?:100644|100755|000000) [a-f0-9]+ [a-f0-9]+ [ADM]$/.test(diff[i])) {
            throw Error("Expected regular Git assets. Check for symbolic links, submodules or unresolved conflicts.");
        }
        changed.add(assetPath(diff[i + 1]));
    }
    if (!headSha) {
        const untracked = records(await git(["ls-files", "--others", "--exclude-standard", "-z", "--", "assets"]));
        for (let i = 0; i < untracked.length; i += 32) {
            job?.throwIfCancelled?.();
            const names = untracked.slice(i, i + 32).map(assetPath);
            const stats = await Promise.all(names.map(name => fs.lstat(path.join(root, name))));
            if (stats.some(stat => !stat.isFile())) throw Error("Expected regular untracked assets. Check for symbolic links.");
            for (const name of names) changed.add(name);
        }
    }
    return [...changed].sort();
}

module.exports = { readSnapshot, changedAssets };
