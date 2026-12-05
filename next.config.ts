import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // ExcelJS is only used by the export route. Keeping it external stops the
  // bundler from trying to inline its Node-only dependencies.
  serverExternalPackages: ["exceljs"],
};

export default nextConfig;
