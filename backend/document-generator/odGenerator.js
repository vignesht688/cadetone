/**
 * Combined OD Form Generator (Phase 12) — DOCX & PDF
 * Reproduces the uploaded college OD Form layout:
 * - Centered headings:
 *     SRI RAMAKRISHNA COLLEGE OF ARTS & SCIENCE (AUTONOMOUS)
 *     NATIONAL CADET CORPS
 *     OD FORM (underlined)
 * - Bordered table with repeating headers:
 *     S.No | Reg No | Name | Department | Shift | Particulars | On Duty
 * - Vertically merged Particulars and On Duty cells across the cadet list.
 * - Footer signatures: NCC Officer (left) and Principal (right).
 */

const {
  AlignmentType,
  BorderStyle,
  Document,
  Packer,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  UnderlineType,
  VerticalAlign,
  VerticalMergeType,
  WidthType,
} = require("docx");
const { renderPdfBuffer } = require("./pdfHelper");

const INSTITUTION_NAME = "SRI RAMAKRISHNA COLLEGE OF ARTS & SCIENCE (AUTONOMOUS)";
const CORPS_NAME = "NATIONAL CADET CORPS";
const FORM_TITLE = "OD FORM";

function formatDepartmentForOd(cadet) {
  const dept = String(cadet.department || "").trim();
  const year = String(cadet.year || "").trim();
  if (!year) return dept.toUpperCase();
  const upperDept = dept.toUpperCase();
  if (/^(I|II|III|1|2|3)\b/.test(upperDept)) return upperDept;
  return `${year.toUpperCase()} ${upperDept}`.trim();
}

function formatShiftForOd(shift) {
  const clean = String(shift || "").trim().replace(/^shift[-\s]*/i, "");
  return clean ? `SHIFT-${clean.toUpperCase()}` : "—";
}

function cellBorders() {
  const border = { style: BorderStyle.SINGLE, size: 6, color: "333333" };
  return { top: border, bottom: border, left: border, right: border };
}

function makeDocxTextCell(text, opts = {}) {
  return new TableCell({
    width: opts.widthPct ? { size: opts.widthPct, type: WidthType.PERCENTAGE } : undefined,
    borders: cellBorders(),
    verticalAlign: opts.verticalAlign || VerticalAlign.CENTER,
    verticalMerge: opts.verticalMerge,
    shading: opts.shading,
    margins: { top: 80, bottom: 80, left: 100, right: 100 },
    children: [
      new Paragraph({
        alignment: opts.alignment || AlignmentType.LEFT,
        children: [
          new TextRun({
            text: String(text ?? ""),
            bold: Boolean(opts.bold),
            font: "Times New Roman",
            size: opts.size || 20, // 10pt
          }),
        ],
      }),
    ],
  });
}

/**
 * Generates the combined OD Form as a Word (.docx) Buffer.
 */
async function generateOdDocx({ cadets, particulars, onDutyWording }) {
  const colWidths = [6, 13, 19, 19, 10, 13, 20]; // sums to 100%

  const headers = ["S.No", "Reg No", "Name", "Department", "Shift", "Particulars", "On Duty"];
  const headerRow = new TableRow({
    tableHeader: true,
    cantSplit: true,
    children: headers.map((h, idx) =>
      makeDocxTextCell(h, {
        widthPct: colWidths[idx],
        bold: true,
        alignment: AlignmentType.CENTER,
        shading: { type: ShadingType.CLEAR, color: "auto", fill: "F2F2F2" },
      })
    ),
  });

  const bodyRows = cadets.map((c, idx) => {
    const isFirst = idx === 0;
    return new TableRow({
      cantSplit: true,
      children: [
        makeDocxTextCell(idx + 1, {
          widthPct: colWidths[0],
          alignment: AlignmentType.CENTER,
        }),
        makeDocxTextCell(c.register_number, {
          widthPct: colWidths[1],
          alignment: AlignmentType.CENTER,
        }),
        makeDocxTextCell(String(c.full_name || "").toUpperCase(), {
          widthPct: colWidths[2],
          alignment: AlignmentType.LEFT,
        }),
        makeDocxTextCell(formatDepartmentForOd(c), {
          widthPct: colWidths[3],
          alignment: AlignmentType.LEFT,
        }),
        makeDocxTextCell(formatShiftForOd(c.shift), {
          widthPct: colWidths[4],
          alignment: AlignmentType.CENTER,
        }),
        makeDocxTextCell(isFirst ? particulars || "—" : "", {
          widthPct: colWidths[5],
          alignment: AlignmentType.CENTER,
          verticalAlign: VerticalAlign.CENTER,
          verticalMerge: isFirst ? VerticalMergeType.RESTART : VerticalMergeType.CONTINUE,
        }),
        makeDocxTextCell(isFirst ? onDutyWording : "", {
          widthPct: colWidths[6],
          alignment: AlignmentType.CENTER,
          verticalAlign: VerticalAlign.CENTER,
          verticalMerge: isFirst ? VerticalMergeType.RESTART : VerticalMergeType.CONTINUE,
        }),
      ],
    });
  });

  const signatureTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: {
      top: { style: BorderStyle.NONE },
      bottom: { style: BorderStyle.NONE },
      left: { style: BorderStyle.NONE },
      right: { style: BorderStyle.NONE },
      insideHorizontal: { style: BorderStyle.NONE },
      insideVertical: { style: BorderStyle.NONE },
    },
    rows: [
      new TableRow({
        children: [
          new TableCell({
            width: { size: 50, type: WidthType.PERCENTAGE },
            children: [
              new Paragraph({
                alignment: AlignmentType.LEFT,
                children: [
                  new TextRun({ text: "NCC Officer", font: "Times New Roman", size: 22 }),
                ],
              }),
            ],
          }),
          new TableCell({
            width: { size: 50, type: WidthType.PERCENTAGE },
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({ text: "Principal", font: "Times New Roman", size: 22 }),
                ],
              }),
            ],
          }),
        ],
      }),
    ],
  });

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            size: {
              orientation: PageOrientation.LANDSCAPE,
              width: 16838, // A4 landscape width in twips (297mm)
              height: 11906, // A4 landscape height in twips (210mm)
            },
            margin: { top: 720, right: 720, bottom: 720, left: 720 },
          },
        },
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 40 },
            children: [
              new TextRun({
                text: INSTITUTION_NAME,
                bold: true,
                font: "Times New Roman",
                size: 26,
              }),
            ],
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 40 },
            children: [
              new TextRun({
                text: CORPS_NAME,
                bold: true,
                font: "Times New Roman",
                size: 24,
              }),
            ],
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 240 },
            children: [
              new TextRun({
                text: FORM_TITLE,
                bold: true,
                underline: { type: UnderlineType.SINGLE },
                font: "Times New Roman",
                size: 24,
              }),
            ],
          }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [headerRow, ...bodyRows],
          }),
          new Paragraph({ spacing: { before: 720 } }),
          signatureTable,
        ],
      },
    ],
  });

  return Packer.toBuffer(doc);
}

/**
 * Generates the combined OD Form as a PDF Buffer.
 */
async function generateOdPdf({ cadets, particulars, onDutyWording }) {
  const headerRow = [
    "S.No",
    "Reg No",
    "Name",
    "Department",
    "Shift",
    "Particulars",
    "On Duty",
  ].map((text) => ({
    text,
    bold: true,
    alignment: "center",
    fillColor: "#F2F2F2",
    margin: [4, 6, 4, 6],
  }));

  const rowCount = cadets.length;
  const bodyRows = cadets.map((c, idx) => {
    const isFirst = idx === 0;
    const row = [
      { text: String(idx + 1), alignment: "center", margin: [3, 5, 3, 5] },
      { text: c.register_number, alignment: "center", margin: [3, 5, 3, 5] },
      { text: String(c.full_name || "").toUpperCase(), margin: [4, 5, 4, 5] },
      { text: formatDepartmentForOd(c), margin: [4, 5, 4, 5] },
      { text: formatShiftForOd(c.shift), alignment: "center", margin: [3, 5, 3, 5] },
    ];

    if (isFirst) {
      row.push({
        text: particulars || "—",
        rowSpan: rowCount,
        alignment: "center",
        margin: [4, 8, 4, 8],
      });
      row.push({
        text: onDutyWording,
        rowSpan: rowCount,
        alignment: "center",
        margin: [4, 8, 4, 8],
      });
    } else {
      row.push({});
      row.push({});
    }
    return row;
  });

  const docDef = {
    pageSize: "A4",
    pageOrientation: "landscape",
    pageMargins: [32, 36, 32, 40],
    defaultStyle: {
      font: "Roboto",
      fontSize: 9.5,
    },
    content: [
      { text: INSTITUTION_NAME, alignment: "center", bold: true, fontSize: 13, margin: [0, 0, 0, 2] },
      { text: CORPS_NAME, alignment: "center", bold: true, fontSize: 11.5, margin: [0, 0, 0, 2] },
      {
        text: FORM_TITLE,
        alignment: "center",
        bold: true,
        decoration: "underline",
        fontSize: 11.5,
        margin: [0, 0, 0, 14],
      },
      {
        table: {
          headerRows: 1,
          dontBreakRows: true,
          widths: ["5%", "12%", "19%", "19%", "10%", "14%", "21%"],
          body: [headerRow, ...bodyRows],
        },
        layout: {
          hLineWidth: () => 0.7,
          vLineWidth: () => 0.7,
          hLineColor: () => "#333333",
          vLineColor: () => "#333333",
        },
      },
      {
        columns: [
          { text: "NCC Officer", alignment: "left", fontSize: 10.5 },
          { text: "Principal", alignment: "right", fontSize: 10.5 },
        ],
        margin: [0, 56, 0, 0],
      },
    ],
  };

  return renderPdfBuffer(docDef);
}

module.exports = {
  generateOdDocx,
  generateOdPdf,
  formatDepartmentForOd,
  formatShiftForOd,
};
