#!/usr/bin/env node
// Prepara o sidecar do app desktop: binário do Node 22 + servidor com dependências de produção.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const cacheDir = join(root, ".cache", "node");
const binDir = join(root, "src-tauri", "binaries");
const sidecarServer = join(root, "src-tauri", "sidecar", "server");

function hostTriple() {
    const out = execFileSync("rustc", ["-vV"], { encoding: "utf8" });
    const m = out.match(/^host:\s*(\S+)/m);
    if (!m) throw new Error("Não consegui ler o host de `rustc -vV`.");
    return m[1];
}

const triple = process.argv[2] || process.env.TAURI_ENV_TARGET_TRIPLE || hostTriple();

const TARGETS = {
    "x86_64-unknown-linux-gnu": "linux-x64",
    "aarch64-unknown-linux-gnu": "linux-arm64",
    "aarch64-apple-darwin": "darwin-arm64",
    "x86_64-apple-darwin": "darwin-x64",
};
const plat = TARGETS[triple];
if (!plat) throw new Error(`Target sem suporte: ${triple}`);

async function download(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Falha ao baixar ${url}: ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
}

async function prepareNode() {
    mkdirSync(cacheDir, { recursive: true });
    mkdirSync(binDir, { recursive: true });
    const base = "https://nodejs.org/dist/latest-v22.x";
    const sums = (await download(`${base}/SHASUMS256.txt`)).toString("utf8");
    const line = sums.split("\n").find((l) => l.trim().endsWith(`-${plat}.tar.gz`));
    if (!line) throw new Error(`Node para ${plat} não encontrado no SHASUMS256.txt`);
    const [sha, file] = line.trim().split(/\s+/);
    const tarball = join(cacheDir, file);

    const ok = () => existsSync(tarball) && createHash("sha256").update(readFileSync(tarball)).digest("hex") === sha;
    if (!ok()) {
        console.log(`Baixando ${file}...`);
        writeFileSync(tarball, await download(`${base}/${file}`));
        if (!ok()) throw new Error(`SHA256 não confere para ${file}`);
    } else {
        console.log(`Usando cache: ${file}`);
    }

    const out = join(cacheDir, `extract-${plat}`);
    rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true });
    execFileSync("tar", ["-xzf", tarball, "-C", out, "--strip-components=1", `${file.replace(/\.tar\.gz$/, "")}/bin/node`]);
    const dest = join(binDir, `node-${triple}`);
    cpSync(join(out, "bin", "node"), dest);
    chmodSync(dest, 0o755);
    rmSync(out, { recursive: true, force: true });
    console.log(`Node -> ${dest}`);
}

function prepareServer() {
    rmSync(sidecarServer, { recursive: true, force: true });
    mkdirSync(sidecarServer, { recursive: true });
    cpSync(join(root, "server", "src"), join(sidecarServer, "src"), { recursive: true });
    for (const f of ["package.json", "package-lock.json"]) cpSync(join(root, "server", f), join(sidecarServer, f));
    execFileSync("npm", ["ci", "--omit=dev"], {
        cwd: sidecarServer,
        stdio: "inherit",
        env: { ...process.env, NODE_LLAMA_CPP_SKIP_DOWNLOAD: "true" },
    });
    pruneMusl(join(sidecarServer, "node_modules"));
    if (plat.startsWith("linux")) pruneCuda(join(sidecarServer, "node_modules", "@node-llama-cpp"));
    console.log(`Servidor -> ${sidecarServer}`);
}

/** Tira binários nativos musl (Alpine): o app roda em glibc e o linuxdeploy do AppImage falha no ldd deles. */
function pruneMusl(dir) {
    // recursivo: há pacotes inteiros (@reflink/*-musl) e arquivos soltos (better-sqlite3/prebuilds/linuxmusl-*.node)
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, ent.name);
        if (ent.name.includes("musl")) rmSync(full, { recursive: true, force: true });
        else if (ent.isDirectory()) pruneMusl(full);
    }
}

/**
 * Tira os binários CUDA do node-llama-cpp (só existem em x64): dependem de libcudart/libcublas,
 * que não vêm no sistema, e o linuxdeploy do AppImage aborta sem elas. Os modelos são pequenos;
 * em GPU o node-llama-cpp usa o Vulkan, senão a CPU.
 */
function pruneCuda(dir) {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
        if (name.includes("cuda")) rmSync(join(dir, name), { recursive: true, force: true });
    }
}

console.log(`Target: ${triple} (${plat})`);
await prepareNode();
prepareServer();
