// Writes mobile/www/app-config.js with the site the app opens, so the offline screen knows where to
// go back to. Run by `npm run ios:sync` / `npm run ios:sync:staging` before `cap sync ios`.
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const url = (process.env.CAP_SERVER_URL || "https://conxion.social").replace(/\/+$/, "");
if (!/^https:\/\//.test(url)) {
  console.error(`CAP_SERVER_URL must start with https:// (got ${url})`);
  process.exit(1);
}
const here = dirname(fileURLToPath(import.meta.url));
writeFileSync(
  join(here, "www", "app-config.js"),
  `// Written by mobile/write-config.mjs before each \`cap sync\` (npm run ios:sync). The offline screen's\n// "Try again" goes back to this address.\nwindow.CONXION_APP_URL = ${JSON.stringify(url)};\n`
);
console.log(`App opens ${url}`);
