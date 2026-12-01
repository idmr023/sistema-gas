import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    agentUpgrade: "security",
    // Esta app lee la sesión (cookie) en el layout y redirige a /login cuando
    // no hay sesión: por diseño esas rutas bloquean en el servidor. Con el
    // nivel "warning" (por defecto) Next valida cada página en desarrollo y
    // reporta el redirect como error ("could not validate instant"). Con
    // "manual-warning" solo se validan los segmentos que exportan `instant`,
    // así que las rutas con `instant = false` quedan tranquilas.
    instantInsights: {
      validationLevel: "manual-warning",
    },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
