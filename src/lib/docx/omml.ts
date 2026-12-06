function localName(node: Node): string {
  const el = node as Element;
  const name = el.localName || el.nodeName || "";
  const idx = name.indexOf(":");
  return idx >= 0 ? name.slice(idx + 1) : name;
}

function childElements(node: Node): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < node.childNodes.length; i++) {
    const child = node.childNodes[i];
    if (child.nodeType === 1) {
      out.push(child as Element);
    }
  }
  return out;
}

function findChild(node: Node, name: string): Element | undefined {
  return childElements(node).find((c) => localName(c) === name);
}

const SYMBOL_MAP: Record<string, string> = {
  "≤": "\\le ",
  "≥": "\\ge ",
  "≠": "\\ne ",
  "≈": "\\approx ",
  "×": "\\times ",
  "÷": "\\div ",
  "±": "\\pm ",
  "∞": "\\infty ",
  "→": "\\to ",
  "←": "\\leftarrow ",
  "⇒": "\\Rightarrow ",
  "⇔": "\\Leftrightarrow ",
  "∈": "\\in ",
  "∉": "\\notin ",
  "⊂": "\\subset ",
  "⊆": "\\subseteq ",
  "∪": "\\cup ",
  "∩": "\\cap ",
  "∀": "\\forall ",
  "∃": "\\exists ",
  "∑": "\\sum ",
  "∏": "\\prod ",
  "∫": "\\int ",
  "α": "\\alpha ",
  "β": "\\beta ",
  "γ": "\\gamma ",
  "δ": "\\delta ",
  "ε": "\\varepsilon ",
  "θ": "\\theta ",
  "λ": "\\lambda ",
  "μ": "\\mu ",
  "π": "\\pi ",
  "σ": "\\sigma ",
  "φ": "\\varphi ",
  "ω": "\\omega ",
  "Δ": "\\Delta ",
  "Σ": "\\Sigma ",
  "Ω": "\\Omega ",
};

function mapMathText(raw: string): string {
  let out = "";
  for (const ch of raw) {
    out += SYMBOL_MAP[ch] ?? ch;
  }
  return out;
}

function convertNode(node: Node): string {
  if (node.nodeType === 3) {
    return mapMathText(node.nodeValue ?? "");
  }
  if (node.nodeType !== 1) return "";

  const name = localName(node);
  const children = childElements(node);

  switch (name) {
    case "oMath":
    case "oMathPara":
    case "e":
    case "num":
    case "den":
    case "sup":
    case "sub":
    case "deg":
    case "lim":
      return children.map(convertNode).join("");

    case "r": {
      const t = findChild(node, "t");
      if (t) return mapMathText(t.textContent ?? "");
      return children.map(convertNode).join("");
    }

    case "t":
      return mapMathText(node.textContent ?? "");

    case "f": {
      const num = findChild(node, "num");
      const den = findChild(node, "den");
      return `\\frac{${num ? convertNode(num) : ""}}{${den ? convertNode(den) : ""}}`;
    }

    case "sSup": {
      const e = findChild(node, "e");
      const sup = findChild(node, "sup");
      return `${e ? convertNode(e) : ""}^{${sup ? convertNode(sup) : ""}}`;
    }

    case "sSub": {
      const e = findChild(node, "e");
      const sub = findChild(node, "sub");
      return `${e ? convertNode(e) : ""}_{${sub ? convertNode(sub) : ""}}`;
    }

    case "sSubSup": {
      const e = findChild(node, "e");
      const sub = findChild(node, "sub");
      const sup = findChild(node, "sup");
      return `${e ? convertNode(e) : ""}_{${sub ? convertNode(sub) : ""}}^{${sup ? convertNode(sup) : ""}}`;
    }

    case "rad": {
      const deg = findChild(node, "deg");
      const e = findChild(node, "e");
      const degText = deg ? convertNode(deg).trim() : "";
      const body = e ? convertNode(e) : "";
      return degText ? `\\sqrt[${degText}]{${body}}` : `\\sqrt{${body}}`;
    }

    case "d": {
      const dPr = findChild(node, "dPr");
      let beg = "(";
      let end = ")";
      if (dPr) {
        const begChr = findChild(dPr, "begChr")?.getAttribute("m:val") ?? findChild(dPr, "begChr")?.getAttribute("val");
        const endChr = findChild(dPr, "endChr")?.getAttribute("m:val") ?? findChild(dPr, "endChr")?.getAttribute("val");
        if (begChr) beg = begChr;
        if (endChr) end = endChr;
      }
      const inner = children
        .filter((c) => localName(c) === "e")
        .map(convertNode)
        .join(", ");
      return `\\left${beg}${inner}\\right${end}`;
    }

    case "nary": {
      const naryPr = findChild(node, "naryPr");
      const chrEl = naryPr ? findChild(naryPr, "chr") : undefined;
      const chr = chrEl?.getAttribute("m:val") ?? chrEl?.getAttribute("val") ?? "∫";
      const op = SYMBOL_MAP[chr]?.trim() ?? "\\int";
      const sub = findChild(node, "sub");
      const sup = findChild(node, "sup");
      const e = findChild(node, "e");
      const subStr = sub && convertNode(sub).trim() ? `_{${convertNode(sub)}}` : "";
      const supStr = sup && convertNode(sup).trim() ? `^{${convertNode(sup)}}` : "";
      return `${op}${subStr}${supStr} ${e ? convertNode(e) : ""}`;
    }

    case "m": {
      const rows = children
        .filter((c) => localName(c) === "mr")
        .map((mr) =>
          childElements(mr)
            .filter((c) => localName(c) === "e")
            .map(convertNode)
            .join(" & ")
        )
        .join(" \\\\ ");
      return `\\begin{bmatrix} ${rows} \\end{bmatrix}`;
    }

    // P1 audit — the nodes real documents use that were missing:
    case "eqArr": {
      // A multi-line aligned system (hệ phương trình): each <e> is a row.
      const rows = children
        .filter((c) => localName(c) === "e")
        .map(convertNode);
      if (rows.length === 0) return children.map(convertNode).join("");
      return `\\begin{aligned} ${rows.join(" \\\\ ")} \\end{aligned}`;
    }

    case "acc": {
      // An accent over a base (dấu mũ / vector / gạch ngang trên đầu).
      // accPr/chr gives the accent character; map the common ones.
      const accPr = findChild(node, "accPr");
      const chrEl = accPr ? findChild(accPr, "chr") : undefined;
      const chr = chrEl?.getAttribute("m:val") ?? chrEl?.getAttribute("val") ?? "";
      const e = findChild(node, "e");
      const base = e ? convertNode(e) : "";
      const accent: Record<string, string> = {
        "^": "\\hat",
        "\u0302": "\\hat",
        "ˆ": "\\hat",
        "→": "\\vec",
        "¯": "\\bar",
        "ˉ": "\\bar",
        "˙": "\\dot",
        "¨": "\\ddot",
        "~": "\\tilde",
        "\u02dc": "\\tilde",
        "ˇ": "\\check",
        "˘": "\\breve",
      };
      const cmd = accent[chr] ?? "\\hat";
      return `${cmd}{${base}}`;
    }

    case "func": {
      // A named function (sin, cos, log...): fName is the name, e the
      // argument. Standard names become \sin etc.; anything else becomes
      // \operatorname{...} so it still typesets upright.
      const fName = findChild(node, "fName");
      const e = findChild(node, "e");
      const name = (fName ? convertNode(fName) : "").trim();
      const arg = e ? convertNode(e) : "";
      const std = ["sin", "cos", "tan", "cot", "sec", "csc", "sinh", "cosh", "tanh", "log", "ln", "exp", "lim", "min", "max", "sup", "inf", "arg", "deg", "det", "gcd", "Pr"];
      const cmd = std.includes(name) ? `\\${name}` : `\\operatorname{${name || "f"}}`;
      return `${cmd}{${arg}}`;
    }

    case "limLow": {
      // A limit below the base (e.g. lim with x→0 underneath).
      const e = findChild(node, "e");
      const lim = findChild(node, "lim");
      return `\\underset{${lim ? convertNode(lim) : ""}}{${e ? convertNode(e) : ""}}`;
    }

    case "limUpp": {
      // A limit above the base.
      const e = findChild(node, "e");
      const lim = findChild(node, "lim");
      return `\\overset{${lim ? convertNode(lim) : ""}}{${e ? convertNode(e) : ""}}`;
    }

    default:
      return children.map(convertNode).join("");
  }
}

export function ommlToLatex(node: Element): string {
  return convertNode(node).trim();
}
