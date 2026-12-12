// Recompute the Content-Security-Policy hashes of docs/index.html after editing its inline script or style.
// Usage: node scripts/relay-csp.mjs
import { createHash } from "crypto";
import { readFileSync, writeFileSync } from "fs";

const path = "docs/index.html";
let html = readFileSync(path, "utf8");
const hash = (s) => `'sha256-${createHash("sha256").update(s).digest("base64")}'`;
const js = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const css = html.match(/<style>([\s\S]*?)<\/style>/)[1];
const csp = `default-src 'none'; script-src ${hash(js)}; style-src ${hash(css)}; base-uri 'none'; form-action 'none'`;
html = html.replace(/<meta http-equiv="Content-Security-Policy" content="[^"]*">/, `<meta http-equiv="Content-Security-Policy" content="${csp}">`);
writeFileSync(path, html);
console.log(csp);
