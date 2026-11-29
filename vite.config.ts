import { defineConfig, type Plugin } from 'vite';

/**
 * Production Content-Security-Policy. connect-src 'self' means the page
 * cannot send data to any other server, which backs up the privacy promise.
 * Only added to the built site (the dev server needs websockets for HMR).
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob: mediastream:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');

function cspPlugin(): Plugin {
  return {
    name: 'inject-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '<meta charset="UTF-8" />',
        `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`,
      );
    },
  };
}

export default defineConfig({
  plugins: [cspPlugin()],
  // Relative base: the same build works at a domain root (Vercel, Netlify,
  // Cloudflare Pages) and under a sub-path (GitHub Pages project sites).
  base: './',
  build: { target: 'es2022' },
});
