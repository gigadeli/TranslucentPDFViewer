// pdf.js の日本語フォント用 CMap 等を public/ にコピーする
import { cpSync, existsSync, mkdirSync } from "node:fs";

const src = "node_modules/pdfjs-dist";
const dst = "public/pdfjs";
mkdirSync(dst, { recursive: true });
for (const dir of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
  if (existsSync(`${src}/${dir}`)) cpSync(`${src}/${dir}`, `${dst}/${dir}`, { recursive: true });
}
