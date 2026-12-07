import { NextResponse } from "next/server";

export const maxDuration = 60;

interface IncomingResource {
  path: string;
  content?: string;
  fileBase64?: string;
  main?: boolean;
}

interface CompileRequestBody {
  compiler?: "pdflatex" | "xelatex" | "lualatex";
  mainTexPath?: string;
  resources?: IncomingResource[];
}

const DEFAULT_REMOTE_URL = "https://latex.ytotech.com/builds/sync";

export async function POST(req: Request) {
  let body: CompileRequestBody;
  try {
    body = (await req.json()) as CompileRequestBody;
  } catch {
    return NextResponse.json(
      { error: "Payload JSON không hợp lệ." },
      { status: 400 }
    );
  }

  const resources = Array.isArray(body.resources) ? body.resources : [];
  if (resources.length === 0) {
    return NextResponse.json(
      { error: "Không có tệp nguồn nào để biên dịch." },
      { status: 400 }
    );
  }

  const remoteUrl = process.env.TEX_REMOTE_URL || DEFAULT_REMOTE_URL;
  const compiler = body.compiler || "pdflatex";

  const ytResources = resources.map((r) => {
    const out: Record<string, unknown> = { path: r.path };
    if (r.main) out.main = true;
    if (typeof r.content === "string") {
      out.content = r.content;
    } else if (typeof r.fileBase64 === "string") {
      out.file = r.fileBase64;
    }
    return out;
  });

  try {
    const upstream = await fetch(remoteUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        compiler,
        resources: ytResources,
      }),
      signal: AbortSignal.timeout(55_000),
    });

    const contentType = upstream.headers.get("content-type") ?? "";
    if (upstream.ok && contentType.includes("application/pdf")) {
      const pdfBytes = await upstream.arrayBuffer();
      return new Response(pdfBytes, {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Cache-Control": "no-store",
        },
      });
    }

    const rawText = await upstream.text();
    let errorMessage = `Remote compiler trả về HTTP ${upstream.status}`;
    let logText = rawText;

    try {
      const parsed = JSON.parse(rawText) as {
        error?: string;
        logs?: string;
        log?: string;
        message?: string;
      };
      if (parsed.error) errorMessage = parsed.error;
      else if (parsed.message) errorMessage = parsed.message;
      if (typeof parsed.logs === "string") logText = parsed.logs;
      else if (typeof parsed.log === "string") logText = parsed.log;
    } catch {
      // keep rawText as logText
    }

    return NextResponse.json(
      { error: errorMessage, log: logText },
      { status: upstream.status >= 400 ? upstream.status : 502 }
    );
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.message
        : "Không thể kết nối tới máy chủ biên dịch LaTeX.";
    return NextResponse.json({ error: msg, log: msg }, { status: 502 });
  }
}
