import path from "node:path";
import { withWorkflow } from "workflow/next";
import type { NextConfig } from "next";

const projectRoot = process.cwd();

const nextConfig: NextConfig = {
  // Keep Turbopack scoped to this app — Desktop/iCloud parent walks can stall file reads.
  turbopack: {
    root: projectRoot,
  },
  outputFileTracingRoot: projectRoot,
};

export default withWorkflow(nextConfig);
