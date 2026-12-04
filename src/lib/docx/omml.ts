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

    default:
      return children.map(convertNode).join("");
  }
}

export function ommlToLatex(node: Element): string {
  return convertNode(node).trim();
}
