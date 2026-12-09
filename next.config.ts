import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  serverExternalPackages: [
    "@node-rs/argon2",
    "nodemailer",
    "exceljs",
    "unpdf",
    "octokit",
  ],
  outputFileTracingIncludes: {
    "/api/upload": ["./node_modules/unpdf/**/*"],
    "/api/templates/sample": ["./node_modules/exceljs/**/*"],
  },
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
