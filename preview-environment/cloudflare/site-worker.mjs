import { controlOrigin, reporter } from "./dist/site-config.mjs";

export default {
  async fetch(request, env) {
    const asset = await env.ASSETS.fetch(request);
    if (!asset.headers.get("Content-Type")?.startsWith("text/html")) return asset;

    const response = new Response(asset.body, asset);
    response.headers.set("Content-Security-Policy", `frame-ancestors ${controlOrigin}; object-src 'none'`);
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    if (request.method !== "GET" || !response.ok) return response;

    response.headers.delete("Content-Length");
    response.headers.delete("ETag");
    return new HTMLRewriter().on("html", {
      element(document) {
        document.append(`<script>${reporter}</script>`, { html: true });
      },
    }).transform(response);
  },
};
