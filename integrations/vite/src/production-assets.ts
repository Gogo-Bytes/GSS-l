import { posix } from 'node:path';
import type { Rollup } from 'vite';
import {
  renderExternalCss,
  type ExternalStylesheetBinding,
  type StylesheetAsset
} from './stylesheet-assets.js';

/** Serializable snapshots travel with Rollup's cached virtual Modules, not with generated JS. */
export type ProductionStylesheet = {
  source: string;
  assets: StylesheetAsset[];
  externalAssets?: StylesheetAsset[];
};

export type DiscardedProductionAsset = { file: string; name: string };

function isExternalBinding(value: unknown): value is ExternalStylesheetBinding {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const kind = Reflect.get(value, 'kind');
  return (
    (kind === 'import' || kind === 'asset') &&
    typeof Reflect.get(value, 'url') === 'string' &&
    typeof Reflect.get(value, 'targetIdentity') === 'string'
  );
}

function isStylesheetAsset(asset: unknown): asset is StylesheetAsset {
  if (!asset || typeof asset !== 'object') {
    return false;
  }
  const kind = Reflect.get(asset, 'kind');
  const publicPath = Reflect.get(asset, 'publicPath');
  const imports = Reflect.get(asset, 'imports');
  if (
    (kind !== 'import' && kind !== 'asset') ||
    (publicPath !== null && typeof publicPath !== 'string') ||
    (imports !== undefined && (!Array.isArray(imports) || !imports.every(isExternalBinding)))
  ) {
    return false;
  }
  return ['url', 'identity', 'path', 'name', 'contents', 'suffix'].every(
    (key) => typeof Reflect.get(asset, key) === 'string'
  );
}

export function isProductionStylesheet(value: unknown): value is ProductionStylesheet {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const source = Reflect.get(value, 'source');
  const assets = Reflect.get(value, 'assets');
  const externalAssets = Reflect.get(value, 'externalAssets');
  if (typeof source !== 'string' || !Array.isArray(assets)) {
    return false;
  }
  if (
    externalAssets !== undefined &&
    (!Array.isArray(externalAssets) || !externalAssets.every(isStylesheetAsset))
  ) {
    return false;
  }
  return assets.every(isStylesheetAsset);
}

export function formatDeploymentUrl(
  base: string,
  fromFileName: string,
  output: { fileName: string; suffix?: string }
): string {
  const relativeBase = base === '' || base === './';
  const path = relativeBase
    ? posix.relative(posix.dirname(fromFileName), output.fileName)
    : output.fileName;
  const encoded = path.split('/').map(encodeURIComponent).join('/');
  const url = relativeBase
    ? encoded.startsWith('../')
      ? encoded
      : `./${encoded}`
    : base + encoded;
  return url + (output.suffix ?? '');
}

/** Emit a CSS asset whose relative URLs must agree with its resolved output path. */
export function emitStabilizedCssAsset<T>(
  context: Rollup.PluginContext,
  bundle: Rollup.OutputBundle,
  name: string,
  render: (cssFileName: string) => { source: string; value: T },
  discarded: DiscardedProductionAsset[]
): { fileName: string; value: T } {
  // Start relative to the output root, before a concrete CSS filename exists.
  let current = render('');
  // Discard only our own candidates; never delete another plugin's deduplicated asset.
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const existing = new Set(Object.keys(bundle));
    const candidate = context.getFileName(
      context.emitFile({ type: 'asset', name, source: current.source })
    );
    const next = render(candidate);
    if (next.source === current.source) {
      return { fileName: candidate, value: next.value };
    }
    if (!existing.has(candidate)) {
      delete bundle[candidate];
      discarded.push({ file: candidate, name });
    }
    current = next;
  }
  context.error(`Cannot stabilize GSS CSS asset URL paths for ${name}.`);
}

function emitRewrittenCssAsset(
  context: Rollup.PluginContext,
  bundle: Rollup.OutputBundle,
  asset: StylesheetAsset,
  base: string,
  resolveOutput: (identity: string) => { fileName: string; suffix: string },
  discarded: DiscardedProductionAsset[]
): string {
  const render = (cssPath: string) =>
    renderExternalCss(asset, (childId) =>
      formatDeploymentUrl(base, cssPath, resolveOutput(childId))
    );
  const relativeBase = base === '' || base === './';
  if (!relativeBase) {
    return context.getFileName(
      context.emitFile({ type: 'asset', name: asset.name, source: render('') })
    );
  }
  return emitStabilizedCssAsset(
    context,
    bundle,
    asset.name,
    (cssFileName) => ({ source: render(cssFileName), value: undefined }),
    discarded
  ).fileName;
}

export function emitProductionAssets(
  context: Rollup.PluginContext,
  bundle: Rollup.OutputBundle,
  assets: readonly StylesheetAsset[],
  base: string
): {
  resolveForCss: (cssFileName: string) => (identity: string) => string;
  discarded: DiscardedProductionAsset[];
} {
  const contents = new Map<string, string>();
  const byIdentity = new Map<string, StylesheetAsset>();
  for (const asset of assets) {
    if (contents.has(asset.path) && contents.get(asset.path) !== asset.contents) {
      context.error(
        `Inconsistent GSS asset snapshot for ${asset.path}. Rebuild from stable inputs.`
      );
    }
    contents.set(asset.path, asset.contents);
    byIdentity.set(asset.identity, asset);
  }
  const publicFiles = new Set(
    assets.flatMap((asset) => (asset.publicPath === null ? [] : [asset.publicPath.slice(1)]))
  );
  for (const name of ['gss-manifest.json', 'gss-report.json', 'gss.css.map']) {
    if (publicFiles.has(name)) {
      context.error(`GSS output ${name} collides with a referenced public resource.`);
    }
  }
  const outputs = new Map<string, { fileName: string; suffix: string }>();
  const discarded: DiscardedProductionAsset[] = [];
  const visiting = new Set<string>();
  const emitIdentity = (identity: string): { fileName: string; suffix: string } => {
    const existing = outputs.get(identity);
    if (existing !== undefined) {
      return existing;
    }
    if (visiting.has(identity)) {
      context.error(`Circular GSS Asset ${identity}.`);
    }
    const asset = byIdentity.get(identity);
    if (!asset) {
      context.error(`Missing emitted GSS Asset ${identity}.`);
    }
    visiting.add(identity);
    let fileName: string;
    try {
      if (asset.publicPath !== null) {
        fileName = asset.publicPath.slice(1);
      } else if (asset.imports?.length) {
        for (const binding of asset.imports) {
          emitIdentity(binding.targetIdentity);
        }
        fileName = emitRewrittenCssAsset(context, bundle, asset, base, emitIdentity, discarded);
      } else {
        fileName = context.getFileName(
          context.emitFile({
            type: 'asset',
            name: asset.name,
            source: Buffer.from(asset.contents, 'base64')
          })
        );
      }
    } finally {
      visiting.delete(identity);
    }
    if (asset.publicPath === null && publicFiles.has(fileName)) {
      context.error(`GSS asset output ${fileName} collides with a referenced public resource.`);
    }
    const emitted = { fileName, suffix: asset.suffix };
    outputs.set(identity, emitted);
    return emitted;
  };
  for (const identity of byIdentity.keys()) {
    emitIdentity(identity);
  }
  const finalFiles = new Set([...outputs.values()].map(({ fileName }) => fileName));
  return {
    discarded: discarded.filter(({ file }) => !finalFiles.has(file)),
    resolveForCss(cssFileName: string) {
      if (publicFiles.has(cssFileName)) {
        context.error(`GSS CSS output ${cssFileName} collides with a referenced public resource.`);
      }
      return (identity: string) => {
        const output = outputs.get(identity);
        if (output === undefined) {
          context.error(`Missing emitted GSS Asset ${identity}.`);
        }
        return formatDeploymentUrl(base, cssFileName, output);
      };
    }
  };
}
