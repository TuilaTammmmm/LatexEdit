/**
 * The vntex (vietnam) package, bundled for the WASM compiler (Phase 1).
 *
 * The BusyTeX TeX Live data packs do NOT ship vntex, but the thesis
 * template loads \RequirePackage[utf8]{vietnam} — so a compile fails at
 * that line unless the package is injected into the engine's VFS. The
 * files live under public/tex/vntex/ (copied from the TeX Live vntex
 * package: tex/latex/vntex/*.sty/.def/.fd + the T5 font files), with a
 * manifest.json listing them. They are fetched once (and cached in
 * memory) the first time a compile needs them.
 *
 * Files are injected FLAT by basename (vietnam.sty, t5enc.def, vnr10.tfm,
 * ...) into the VFS root — the same directory as the main .tex — so
 * kpathsea finds them without a texmf tree.
 */
import type { ProjectFileInput } from "./compiler";

interface VntexManifest {
  files: string[];
}

let cache: ProjectFileInput[] | null = null;

async function fetchBytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Không tải được ${url} (${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}

/** All vntex files as VFS inputs (basename → bytes). Cached after the
 *  first load. Text files (.sty/.def/.fd/.tex) are decoded as UTF-8
 *  strings so the compiler's NFC normalisation applies; font binaries
 *  stay as Uint8Array. */
export async function getVntexFiles(): Promise<ProjectFileInput[]> {
  if (cache) return cache;
  const manifest: VntexManifest = await (
    await fetch("/tex/vntex/manifest.json")
  ).json();
  const out: ProjectFileInput[] = [];
  for (const rel of manifest.files) {
    const bytes = await fetchBytes(`/tex/vntex/${rel}`);
    const base = rel.split("/").pop() ?? rel;
    const isText = /\.(sty|def|fd|tex)$/i.test(base);
    out.push({
      path: base,
      content: isText
        ? new TextDecoder("utf-8").decode(bytes)
        : bytes,
    });
  }
  cache = out;
  return out;
}
