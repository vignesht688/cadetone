/**
 * Shared server-side pdfmake Printer configured with bundled Roboto fonts.
 */

const PdfPrinter = require("pdfmake/src/printer");
const vfsFonts = require("pdfmake/build/vfs_fonts");

function getFontBuffer(name) {
  const map = vfsFonts.pdfMake ? vfsFonts.pdfMake.vfs : vfsFonts;
  const b64 = map[name];
  if (!b64) {
    throw new Error(`Missing bundled pdfmake font: ${name}`);
  }
  return Buffer.from(b64, "base64");
}

const printer = new PdfPrinter({
  Roboto: {
    normal: getFontBuffer("Roboto-Regular.ttf"),
    bold: getFontBuffer("Roboto-Medium.ttf"),
    italics: getFontBuffer("Roboto-Italic.ttf"),
    bolditalics: getFontBuffer("Roboto-MediumItalic.ttf"),
  },
});

/**
 * Renders a pdfmake document definition to a Buffer.
 * @param {object} docDefinition
 * @returns {Promise<Buffer>}
 */
function renderPdfBuffer(docDefinition) {
  return new Promise((resolve, reject) => {
    const pdfDoc = printer.createPdfKitDocument(docDefinition);
    const chunks = [];
    pdfDoc.on("data", (chunk) => chunks.push(chunk));
    pdfDoc.on("end", () => resolve(Buffer.concat(chunks)));
    pdfDoc.on("error", reject);
    pdfDoc.end();
  });
}

module.exports = { renderPdfBuffer };
