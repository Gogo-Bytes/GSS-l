import { readFile, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, posix, relative, resolve } from 'node:path';
import {
  discoverStylesheetAssets,
  type GssAssetDependency,
  type GssAssetReference
} from '@gss-l/compiler';
import { inspectExternalCss, isNonLocalCssUrl } from '@gss-l/compiler/internal/external-css';
import { normalizePath } from 'vite';

export type ExternalStylesheetBinding = {
  readonly kind: 'import' | 'asset';
  readonly url: string;
  readonly targetIdentity: string;
};

/** Host-owned bytes and references shared by dev delivery and Rollup source snapshots. */
export type StylesheetAsset = GssAssetReference & {
  path: string;
  name: string;
  contents: string;
  suffix: string;
  publicPath: string | null;
  readonly imports?: readonly ExternalStylesheetBinding[];
};

export type ReadStylesheetAssetsResult = {
  assets: StylesheetAsset[];
  externalAssets: StylesheetAsset[];
};

type AssetReadContext = {
  projectRoot: string;
  publicDir: string;
  watch: (path: string) => void;
  authorize: ((path: string) => void) | undefined;
  ancestors: string[];
  externalAssets: StylesheetAsset[];
  externalIdentities: Set<string>;
  visitedByIdentity: Map<string, StylesheetAsset>;
};

export async function readStylesheetAssets(
  id: string,
  source: string,
  projectRoot: string,
  publicDir: string,
  watch: (path: string) => void,
  authorize?: (path: string) => void
): Promise<ReadStylesheetAssetsResult> {
  const discovery = discoverStylesheetAssets({ id, source });
  // Let replaceStylesheet report the original structured parse diagnostics.
  if (discovery.diagnostics.some(({ severity }) => severity === 'error')) {
    return { assets: [], externalAssets: [] };
  }
  const context: AssetReadContext = {
    projectRoot,
    publicDir,
    watch,
    authorize,
    ancestors: [],
    externalAssets: [],
    externalIdentities: new Set(),
    visitedByIdentity: new Map()
  };
  const assets: StylesheetAsset[] = [];
  for (const dependency of discovery.dependencies) {
    if (isNonLocalCssUrl(dependency.url)) {
      continue;
    }
    assets.push(await readDependencyAsset(id, false, dependency, context));
  }
  return { assets, externalAssets: context.externalAssets };
}

export function renderExternalCss(
  asset: StylesheetAsset,
  resolveIdentity: (identity: string) => string
): string {
  const source = Buffer.from(asset.contents, 'base64').toString('utf8');
  if (!asset.imports?.length) {
    return source;
  }
  const targets = new Map(
    asset.imports.map((binding) => [`${binding.kind}\0${binding.url}`, binding.targetIdentity])
  );
  return inspectExternalCss(source, asset.path).render(({ kind, url }) => {
    const target = targets.get(`${kind}\0${url}`);
    return target === undefined ? undefined : resolveIdentity(target);
  });
}

async function readDependencyAsset(
  importerId: string,
  importerIsPublic: boolean,
  dependency: GssAssetDependency,
  context: AssetReadContext
): Promise<StylesheetAsset> {
  const { kind, url } = dependency;
  const { suffix, publicPath, requested } = resolveRequestedAsset(
    importerId,
    url,
    context.publicDir,
    importerIsPublic
  );
  context.authorize?.(requested);
  context.watch(requested);
  let path: string;
  try {
    path = normalizePath(await realpath(requested));
  } catch (cause) {
    throw new Error(`Cannot read GSS asset ${url} from ${importerId}.`, { cause });
  }
  context.authorize?.(path);
  context.watch(path);
  if (kind === 'import' && path.endsWith('.gss')) {
    throw new Error(`Stylesheet ${importerId} cannot @import GSS stylesheet ${url}.`);
  }
  if (kind === 'import' && context.ancestors.includes(path)) {
    throw new Error(
      `Circular GSS stylesheet @import: ${[...context.ancestors, path].join(' -> ')}.`
    );
  }
  const logicalPath = normalizePath(relative(context.projectRoot, path));
  if (publicPath === null && isAbsolute(logicalPath)) {
    throw new Error('Cannot derive a project-relative Asset identity.');
  }
  const baseIdentity =
    publicPath === null ? ['file', logicalPath, suffix] : ['public', publicPath, suffix];
  const identity = JSON.stringify(kind === 'import' ? ['import', ...baseIdentity] : baseIdentity);
  const cached = context.visitedByIdentity.get(identity);
  if (cached) {
    return { ...cached, url };
  }
  let bytes: Buffer;
  try {
    bytes = await readFile(path);
  } catch (cause) {
    throw new Error(`Cannot read GSS asset ${url} from ${importerId}.`, { cause });
  }
  const baseAsset: StylesheetAsset = {
    kind,
    url,
    identity,
    publicPath,
    path,
    name: basename(path),
    suffix,
    contents: bytes.toString('base64')
  };
  if (kind !== 'import') {
    context.visitedByIdentity.set(identity, baseAsset);
    return baseAsset;
  }
  const imports = await readNestedExternalDependencies(
    path,
    publicPath !== null ? requested : path,
    publicPath !== null,
    url,
    importerId,
    bytes.toString('utf8'),
    context
  );
  const resolvedAsset = { ...baseAsset, imports };
  context.visitedByIdentity.set(identity, resolvedAsset);
  return resolvedAsset;
}

async function readNestedExternalDependencies(
  canonicalPath: string,
  basePath: string,
  isPublic: boolean,
  authoredUrl: string,
  importerId: string,
  source: string,
  context: AssetReadContext
): Promise<ExternalStylesheetBinding[]> {
  let dependencies: readonly GssAssetDependency[];
  try {
    dependencies = inspectExternalCss(source, canonicalPath).dependencies;
  } catch (cause) {
    throw new Error(`Cannot parse external CSS ${authoredUrl} from ${importerId}.`, { cause });
  }
  context.ancestors.push(canonicalPath);
  try {
    const bindings: ExternalStylesheetBinding[] = [];
    for (const child of dependencies) {
      if (isNonLocalCssUrl(child.url)) {
        continue;
      }
      const childAsset = await readDependencyAsset(basePath, isPublic, child, context);
      if (!context.externalIdentities.has(childAsset.identity)) {
        context.externalIdentities.add(childAsset.identity);
        context.externalAssets.push(childAsset);
      }
      bindings.push({
        kind: child.kind,
        url: child.url,
        targetIdentity: childAsset.identity
      });
    }
    return bindings;
  } finally {
    context.ancestors.pop();
  }
}

function resolveRequestedAsset(
  id: string,
  url: string,
  publicDir: string,
  importerIsPublic: boolean
): { suffix: string; publicPath: string | null; requested: string } {
  const split = url.search(/[?#]/);
  const pathname = split < 0 ? url : url.slice(0, split);
  const suffix = split < 0 ? '' : url.slice(split);
  const rootPublicPath = pathname.startsWith('/')
    ? posix.normalize(decodeURIComponent(pathname))
    : null;
  if (rootPublicPath !== null && !publicDir) {
    throw new Error(`Cannot read GSS asset ${url}: publicDir is disabled.`);
  }
  const requested = normalizePath(
    rootPublicPath === null
      ? resolve(dirname(id), decodeURIComponent(pathname))
      : resolve(publicDir, `.${rootPublicPath}`)
  );
  if (rootPublicPath !== null || importerIsPublic) {
    const publicRelative = normalizePath(relative(publicDir, requested));
    if (publicRelative === '..' || publicRelative.startsWith('../') || isAbsolute(publicRelative)) {
      throw new Error(`GSS public asset escapes publicDir: ${url}.`);
    }
    return {
      suffix,
      publicPath: rootPublicPath ?? `/${publicRelative}`,
      requested
    };
  }
  return { suffix, publicPath: null, requested };
}
