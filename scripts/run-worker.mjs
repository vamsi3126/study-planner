import path from "path";
import { pathToFileURL } from "url";
import { build } from "esbuild";

const outFile = path.resolve(process.cwd(), ".next/worker.mjs");

await build({
  entryPoints: [path.resolve(process.cwd(), "src/worker/index.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  packages: "external",
  outfile: outFile,
  tsconfig: path.resolve(process.cwd(), "tsconfig.json"),
  logLevel: "silent",
});

await import(pathToFileURL(outFile).href);
