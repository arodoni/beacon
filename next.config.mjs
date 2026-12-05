import { detectGithubRepo } from "./src/lib/github-repo.mjs";

const basePath = process.env.BASE_PATH || "";

// The GitHub repository the docs are pushed to, as owner/repo. The Editor
// opens pages from it and sends pull requests to it. There's no setting for
// it: see src/lib/github-repo.mjs for where it's detected from.
const githubRepo = detectGithubRepo();

const nextConfig = {
  reactStrictMode: true,
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  basePath,
  assetPrefix: basePath,
  // Inline these at build time so client components can read them without
  // the NEXT_PUBLIC_ prefix.
  env: {
    BASE_PATH: basePath,
    PRODUCT_NAME: process.env.PRODUCT_NAME || "",
    SITE_URL: process.env.SITE_URL || "",
    DOCS_REPO: githubRepo,
  },
};

export default nextConfig;
