import type { TemplateRecord } from "../types";

const TOPIC_DETAIL_TEX = `% Gói & Cấu hình tài liệu
\\documentclass[en]{IPLeiriaThesis}

\\usepackage{listings}
\\usepackage{enumitem}
\\usepackage{tikz}
\\usepackage{booktabs}
\\usepackage{tabularx}
\\usepackage{multirow}
\\usepackage{longtable}

\\lstset{
    basicstyle=\\ttfamily\\footnotesize,
    keywordstyle=\\bfseries\\color{blue!70!black},
    commentstyle=\\itshape\\color{gray!70!black},
    stringstyle=\\color{green!50!black},
    numbers=left,
    numberstyle=\\tiny\\color{gray},
    stepnumber=1,
    numbersep=6pt,
    backgroundcolor=\\color{gray!3},
    showspaces=false,
    showstringspaces=false,
    showtabs=false,
    frame=single,
    rulecolor=\\color{gray!30},
    tabsize=4,
    captionpos=b,
    breaklines=true,
    breakatwhitespace=false
}

% Tài liệu về các tham số
\\input{Variables/Variables}

\\makeglossaries
\\loadglsentries{Matter/04-Glossary}
\\loadglsentries[\\acronymtype]{Matter/05-Acronyms}

\\begin{document}

\\include{Matter/00-Cover}
\\include{Matter/01-FPage}

\\pagenumbering{roman}
\\include{Matter/03-Acknowledgements}
\\include{Chapters/00-Abstract}

\\renewcommand{\\contentsname}{Mục lục}
\\renewcommand{\\listfigurename}{Danh sách hình vẽ}
\\renewcommand{\\listtablename}{Danh sách bảng biểu}

\\tableofcontents
\\listoffigures
\\listoftables

\\renewcommand{\\glossaryname}{Chú giải thuật ngữ}
\\renewcommand{\\acronymname}{Danh mục từ viết tắt}
\\renewcommand{\\tablename}{Bảng}
\\renewcommand{\\bibname}{Tài liệu tham khảo}

\\printglossary
\\printglossary[type=\\acronymtype]

\\pagenumbering{arabic}

% BEGIN_CHAPTERS
\\include{Chapters/01-Chuong1}
% END_CHAPTERS

\\printbibliography

\\input{Matter/08-BPage}
\\end{document}
`;

const VARIABLES_TEX = `% Authors
\\firstauthor{Thành viên 1 - Mã SV}
\\secondauthor{Thành viên 2 - Mã SV}

% Supervisor
\\supervisor{TS. Giảng viên hướng dẫn}
\\supervisormail{email@university.edu.vn}

% Title & Metadata
\\title{BÁO CÁO BÀI TẬP LỚN}
\\subtitle{TÊN ĐỀ TÀI NGHIÊN CỨU}
\\university{Học viện Công nghệ Bưu chính Viễn thông}
\\department{Khoa Công nghệ Thông tin}
\\degree{Lớp: ... -- Nhóm ...}
\\course{Học phần: ...}
\\date{Hà Nội, \\number\\year}
`;

const IPLEIRIA_CLS_STUB = `% IPLeiriaThesis.cls (Preset stub — thay bằng file .cls gốc nếu cần đầy đủ theme)
\\NeedsTeXFormat{LaTeX2e}
\\ProvidesClass{IPLeiriaThesis}[2024/08/08 IPLeiria Thesis Class]
\\DeclareOption{en}{\\def\\IPLeiria@language{english}}
\\DeclareOption{pt}{\\def\\IPLeiria@language{portuguese}}
\\DeclareOption*{\\PassOptionsToClass{\\CurrentOption}{report}}
\\ProcessOptions\\relax
\\LoadClass[a4paper,twoside,11pt]{report}
\\RequirePackage[main=english,portuguese]{babel}
\\RequirePackage[utf8]{vietnam}
\\RequirePackage{graphicx}
\\RequirePackage{amsmath,amssymb}
\\RequirePackage[dvipsnames]{xcolor}
\\RequirePackage{float}
\\RequirePackage[top=2.5cm,bottom=2.5cm,left=3.2cm,right=3.2cm]{geometry}
\\RequirePackage{hyperref}
\\RequirePackage{glossaries}
\\RequirePackage{biblatex}
\\newcommand{\\firstauthor}[1]{\\gdef\\@firstauthor{#1}}
\\newcommand{\\secondauthor}[1]{\\gdef\\@secondauthor{#1}}
\\newcommand{\\supervisor}[1]{\\gdef\\@supervisor{#1}}
\\newcommand{\\supervisormail}[1]{\\gdef\\@supervisormail{#1}}
\\newcommand{\\subtitle}[1]{\\gdef\\@subtitle{#1}}
\\newcommand{\\university}[1]{\\gdef\\@university{#1}}
\\newcommand{\\department}[1]{\\gdef\\@department{#1}}
\\newcommand{\\degree}[1]{\\gdef\\@degree{#1}}
\\newcommand{\\course}[1]{\\gdef\\@course{#1}}
\\newcommand{\\getLanguage}{\\IPLeiria@language}
`;

export function getBuiltinLatexTemplate(): TemplateRecord {
  return {
    id: "builtin-latex-template",
    name: "PTIT / IPLeiriaThesis (Latex_Template)",
    description:
      "Mẫu báo cáo tách TopicDetail.tex, Variables/, Matter/, Chapters/, Figures/ và Bibliography/",
    isBuiltin: true,
    mainFile: "TopicDetail.tex",
    createdAt: 0,
    splitRules: [
      {
        keywords: ["lời cảm ơn", "cảm ơn", "acknowledgement"],
        targetPath: "Matter/03-Acknowledgements.tex",
        kind: "matter",
      },
      {
        keywords: ["tóm tắt", "abstract"],
        targetPath: "Chapters/00-Abstract.tex",
        kind: "abstract",
      },
      {
        keywords: ["tài liệu tham khảo", "bibliography", "references"],
        targetPath: "Bibliography/Bibliography.bib",
        kind: "bibliography",
      },
      {
        keywords: ["phụ lục", "appendix", "annex"],
        targetPath: "Matter/06-Appendices.tex",
        kind: "appendix",
      },
    ],
    files: [
      { path: "TopicDetail.tex", type: "text", content: TOPIC_DETAIL_TEX },
      { path: "IPLeiriaThesis.cls", type: "text", content: IPLEIRIA_CLS_STUB },
      { path: "Variables/Variables.tex", type: "text", content: VARIABLES_TEX },
      {
        path: "Matter/00-Cover.tex",
        type: "text",
        content: "\\begin{titlepage}\n\\centering\n{\\Large \\bfseries \\@university}\\\\[1cm]\n{\\huge \\bfseries \\@title}\\\\[0.5cm]\n{\\large \\@subtitle}\n\\end{titlepage}\n",
      },
      { path: "Matter/01-FPage.tex", type: "text", content: "\\thispagestyle{empty}\n\\null\\newpage\n" },
      {
        path: "Matter/03-Acknowledgements.tex",
        type: "text",
        content: "\\thispagestyle{plain}\n\\chapter*{Lời cảm ơn}\n\nNội dung lời cảm ơn.\n",
      },
      { path: "Matter/04-Glossary.tex", type: "text", content: "% Thuật ngữ\n" },
      { path: "Matter/05-Acronyms.tex", type: "text", content: "% Từ viết tắt\n" },
      { path: "Matter/08-BPage.tex", type: "text", content: "% Trang bìa sau\n" },
      {
        path: "Chapters/00-Abstract.tex",
        type: "text",
        content: "\\thispagestyle{plain}\n\\chapter*{Tóm tắt báo cáo}\n\nNội dung tóm tắt.\n",
      },
      {
        path: "Bibliography/Bibliography.bib",
        type: "text",
        content: "% Tài liệu tham khảo BibTeX\n",
      },
    ],
  };
}
