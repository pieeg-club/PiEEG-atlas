import { createHash } from 'node:crypto';
import type { Plugin } from 'vite';
import { DATA_BASE } from './site.ts';

const CHARSET = '<meta charset="UTF-8" />';

/** The text of each inline script in a page, as the browser hashes it. */
export function inlineScripts(html: string): string[] {
  return [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(
    ([, text]) => text!,
  );
}

/**
 * The page's Content-Security-Policy.
 * Allows `'self'` plus the configured S3/CDN data origin when external.
 */
export function pagePolicy(scripts: readonly string[], dataBase = DATA_BASE): string {
  const hashes = scripts.map(
    (text) => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`,
  );
  const connectSources = ["'self'"];
  if (/^https?:\/\//.test(dataBase)) {
    connectSources.push(new URL(dataBase).origin);
  }
  return [
    "default-src 'self'",
    `script-src 'self' ${hashes.join(' ')} 'wasm-unsafe-eval'`,
    "style-src 'self' 'unsafe-inline'",
    `connect-src ${connectSources.join(' ')}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

/**
 * Writes the policy into the built page as a meta tag, since GitHub Pages sends no headers. It runs
 * after every other transform, so it hashes the inline scripts as the page ships them, and goes
 * right after the charset, ahead of any script. Development has no policy: Vite's dev server
 * injects inline scripts of its own.
 */
export function contentSecurityPolicy(): Plugin {
  return {
    name: 'content-security-policy',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        if (!html.includes(CHARSET)) throw new Error(`index.html has no ${CHARSET}`);
        const meta = `<meta http-equiv="Content-Security-Policy" content="${pagePolicy(inlineScripts(html))}" />`;
        return html.replace(CHARSET, () => `${CHARSET}\n    ${meta}`);
      },
    },
  };
}
