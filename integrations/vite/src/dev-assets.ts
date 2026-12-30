import { createHash } from 'node:crypto';
import { lookup } from 'mrmime';
import { isFileLoadingAllowed, send, type ViteDevServer } from 'vite';
import { renderExternalCss, type StylesheetAsset } from './stylesheet-assets.js';

type ServedAsset = {
  path: string;
  name: string;
  bytes: Buffer;
};

type AssetContribution = {
  assets: StylesheetAsset[];
  externalAssets?: StylesheetAsset[];
};

function decodeSegment(segment: string): string | undefined {
  if (!segment || segment.includes('/')) {
    return undefined;
  }
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
}

function buildDevAssetMap(prefix: string, contributions: Iterable<AssetContribution>) {
  const byIdentity = new Map<string, StylesheetAsset>();
  for (const contribution of contributions) {
    for (const asset of contribution.externalAssets ?? []) {
      byIdentity.set(asset.identity, asset);
    }
    for (const asset of contribution.assets) {
      byIdentity.set(asset.identity, asset);
    }
  }
  const next = new Map<string, ServedAsset>();
  const urls = new Map<string, string>();
  const visiting = new Set<string>();
  const resolveIdentity = (identity: string): string => {
    const existing = urls.get(identity);
    if (existing !== undefined) {
      return existing;
    }
    if (visiting.has(identity)) {
      throw new Error(`Circular dev GSS Asset ${identity}.`);
    }
    const asset = byIdentity.get(identity);
    if (!asset) {
      throw new Error(`Missing dev GSS Asset ${identity}.`);
    }
    visiting.add(identity);
    let bytes: Buffer;
    try {
      bytes = asset.imports?.length
        ? Buffer.from(renderExternalCss(asset, resolveIdentity), 'utf8')
        : Buffer.from(asset.contents, 'base64');
    } finally {
      visiting.delete(identity);
    }
    const token = createHash('sha256')
      .update(JSON.stringify([asset.identity, asset.path, bytes.toString('base64')]))
      .digest('hex');
    next.set(token, { path: asset.path, name: asset.name, bytes });
    const fragmentAt = asset.suffix.indexOf('#');
    const query = fragmentAt < 0 ? asset.suffix : asset.suffix.slice(0, fragmentAt);
    const fragment = fragmentAt < 0 ? '' : asset.suffix.slice(fragmentAt);
    const url = `${prefix}${token}/${encodeURIComponent(asset.name)}${query}${query ? '&' : '?'}gss-v=${token}${fragment}`;
    urls.set(identity, url);
    return url;
  };
  for (const identity of byIdentity.keys()) {
    resolveIdentity(identity);
  }
  return { next, urls };
}

/** Already-resolved byte snapshots bypass Vite's second CSS URL resolution/automatic SVG inlining. */
export function createDevAssetOwner(server: ViteDevServer) {
  const prefix = `${server.config.base}@gss-l/assets/`;
  let current = new Map<string, ServedAsset>();
  let previous = new Map<string, ServedAsset>();
  let retirement: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  return {
    // Install after Vite's host/CORS/base middleware, before its HTML transform middleware.
    install() {
      server.middlewares.use((request, response, next) => {
        const pathname = new URL(request.originalUrl ?? request.url ?? '/', 'http://gss.invalid')
          .pathname;
        if (!pathname.startsWith(prefix)) {
          return next();
        }
        const rest = pathname.slice(prefix.length);
        const slash = rest.indexOf('/');
        const token = slash < 0 ? '' : rest.slice(0, slash);
        const requestedName = slash < 0 ? undefined : decodeSegment(rest.slice(slash + 1));
        const asset = disposed ? undefined : (current.get(token) ?? previous.get(token));
        if (!asset || requestedName !== asset.name) {
          response.statusCode = 404;
          response.end();
          return;
        }
        if (!isFileLoadingAllowed(server.config, asset.path)) {
          response.statusCode = 403;
          response.end();
          return;
        }
        if (request.method !== 'GET' && request.method !== 'HEAD') {
          response.statusCode = 405;
          response.end();
          return;
        }
        send(request, response, asset.bytes, lookup(asset.name) ?? 'application/octet-stream', {
          etag: `"${token}"`,
          cacheControl: 'no-cache',
          headers: { ...server.config.server.headers, 'X-Content-Type-Options': 'nosniff' }
        });
      });
    },
    resolve(contributions: Iterable<AssetContribution>) {
      const { next, urls } = buildDevAssetMap(prefix, contributions);
      if (next.size !== current.size || [...next.keys()].some((key) => !current.has(key))) {
        previous = current;
        current = next;
        clearTimeout(retirement);
        // One bounded prior generation lets in-flight CSS link replacements finish.
        retirement = setTimeout(() => previous.clear(), 30000);
        retirement.unref();
      }
      return (identity: string) => {
        const url = urls.get(identity);
        if (!url) {
          throw new Error(`Missing dev GSS Asset ${identity}.`);
        }
        return url;
      };
    },
    dispose() {
      disposed = true;
      clearTimeout(retirement);
      current.clear();
      previous.clear();
    }
  };
}
