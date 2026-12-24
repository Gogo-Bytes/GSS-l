import type { AtRule } from 'postcss';
import { parseCss } from './parse-css.js';
import { transform, type Targets } from 'lightningcss';
import { asciiLowercase, cssToken, cssTokens, wholeIdentifier } from '../domain/css-syntax.js';
import { conditionQuery } from './postcss-at-rules.js';
import { readDeclaration } from './postcss-declaration.js';
import type {
  CompatibilityTransformer,
  PhysicalDeclaration
} from '../application/compatibility-transformer.js';

const supportedBrowsers = new Set(['chrome', 'edge', 'firefox', 'safari', 'ios_saf']);

/** No Browserslist discovery: the caller supplies ordered, already-resolved host stages. */
export function createCompatibilityTransformer(
  stages: readonly Readonly<Record<string, string>>[]
): CompatibilityTransformer | undefined {
  const targetStages = encodeTargetStages(stages);
  if (!targetStages) {
    return undefined;
  }
  const cache = new Map<string, readonly PhysicalDeclaration[] | undefined>();
  return {
    expand(declaration) {
      const key = JSON.stringify(declaration);
      if (cache.has(key)) {
        return cache.get(key);
      }
      const physical = expandDeclarationWithTargets(targetStages, declaration);
      cache.set(key, physical);
      return physical;
    },
    expandResource(css, kind) {
      return expandResourceWithTargets(targetStages, css, kind);
    }
  };
}

function encodeTargetStages(
  stages: readonly Readonly<Record<string, string>>[]
): Targets[] | undefined {
  if (!Array.isArray(stages) || stages.length === 0) {
    return undefined;
  }
  const targetStages: Targets[] = [];
  for (const versions of stages) {
    if (
      !versions ||
      typeof versions !== 'object' ||
      Array.isArray(versions) ||
      Object.keys(versions).length === 0 ||
      Object.keys(versions).some((name) => !supportedBrowsers.has(name))
    ) {
      return undefined;
    }
    const targets: Targets = {};
    for (const [name, version] of Object.entries(versions)) {
      if (typeof version !== 'string' || !/^\d{1,3}(?:\.\d{1,3}){0,2}$/.test(version)) {
        return undefined;
      }
      const components = version.split('.').map(Number);
      if (components.some((component) => component > 255)) {
        return undefined;
      }
      (targets as Record<string, number>)[name] =
        ((components[0] ?? 0) << 16) | ((components[1] ?? 0) << 8) | (components[2] ?? 0);
    }
    targetStages.push(targets);
  }
  return targetStages;
}

// Lightning CSS can unquote "Brand " as Brand, merging distinct families and their assets.
function hasPaddedFontName({ property, value }: PhysicalDeclaration): boolean {
  const key = property.includes('\\')
    ? asciiLowercase(wholeIdentifier(property)?.value ?? '')
    : property;
  if (key !== 'font-family' && key !== 'font') {
    return false;
  }
  return cssTokens(value).some(
    ({ raw }) =>
      (raw[0] === cssToken.String || raw[0] === cssToken.Ident) &&
      (raw[4].value.startsWith(' ') || raw[4].value.endsWith(' '))
  );
}

function expandDeclarationWithTargets(
  targetStages: readonly Targets[],
  declaration: Parameters<CompatibilityTransformer['expand']>[0]
): readonly PhysicalDeclaration[] | undefined {
  if (hasPaddedFontName(declaration)) {
    return undefined;
  }
  let physical: readonly PhysicalDeclaration[] | undefined = [declaration];
  try {
    const probe = '.gss-compat-probe';
    for (const targets of targetStages) {
      const css = `${probe} { ${physical
        .map(
          ({ property, value, important }) =>
            `${property}: ${value}${important ? ' !important' : ''};`
        )
        .join(' ')} }`;
      const result = transform({
        filename: 'declaration.css',
        code: new TextEncoder().encode(css),
        targets,
        minify: false
      });
      const root = parseCss(result.code.toString());
      const rule = root.nodes[0];
      if (
        result.warnings.length ||
        root.nodes.length !== 1 ||
        rule?.type !== 'rule' ||
        rule.selector !== probe ||
        rule.nodes.length === 0 ||
        !rule.nodes.every((node) => node.type === 'decl')
      ) {
        return undefined;
      }
      physical = rule.nodes.map((node) => readDeclaration(node, 'physical'));
    }
  } catch {
    return undefined; /* Never silently emit untransformed CSS. */
  }
  return physical;
}

// Keep the rest of a keyframe eligible for prefixing. No placeholder may alias an authored var().
function protectFontValues(rule: AtRule, css: string) {
  const originals = new Map<string, string>();
  if (rule.name === 'property') {
    return originals;
  }
  let names: Set<string> | undefined;
  let index = 0;
  rule.walkDecls((node) => {
    const declaration = readDeclaration(node, rule.name === 'keyframes' ? 'style' : 'descriptor');
    if (!hasPaddedFontName(declaration)) {
      return;
    }
    names ??= new Set(
      cssTokens(css).flatMap(({ raw }) => (raw[0] === cssToken.Ident ? [raw[4].value] : []))
    );
    while (names.has(`--gss-font-${index}`)) {
      index++;
    }
    node.value = `var(--gss-font-${index++})`;
    originals.set(node.value, declaration.value);
  });
  return originals;
}

function expandResourceWithTargets(
  targetStages: readonly Targets[],
  css: string,
  kind: 'keyframes' | 'property' | 'font-face'
): string | undefined {
  try {
    const root = parseCss(css);
    const wrappers: { name: string; params: string }[] = [];
    let current = root.nodes[0];
    if (root.nodes.length !== 1) {
      return undefined;
    }
    while (
      current?.type === 'atrule' &&
      ['layer', 'media', 'supports', 'container'].includes(current.name)
    ) {
      if (current.nodes?.length !== 1) {
        return undefined;
      }
      wrappers.push({ name: current.name, params: conditionQuery(current) });
      current = current.nodes[0];
    }
    if (current?.type !== 'atrule' || current.name !== kind) {
      return undefined;
    }
    const originals = protectFontValues(current, css);
    let transformed = current.toString();
    for (const targets of targetStages) {
      const result = transform({
        filename: 'resource.css',
        code: new TextEncoder().encode(transformed),
        targets,
        minify: false
      });
      if (result.warnings.length) {
        return undefined;
      }
      const output = parseCss(result.code.toString());
      if (
        !output.nodes.length ||
        !output.nodes.every(
          (node) =>
            node.type === 'atrule' &&
            (node.name === kind || (kind === 'keyframes' && node.name === '-webkit-keyframes')) &&
            node.params === current.params &&
            node.nodes?.length &&
            (kind === 'keyframes'
              ? node.nodes.every(
                  (frame) =>
                    frame.type === 'rule' && frame.nodes.every((decl) => decl.type === 'decl')
                )
              : node.nodes.every((decl) => decl.type === 'decl'))
        )
      ) {
        return undefined;
      }
      transformed = output.toString();
    }
    for (const wrapper of wrappers.reverse()) {
      transformed = `@${wrapper.name} ${wrapper.params} {\n${transformed
        .split('\n')
        .map((line) => `  ${line}`)
        .join('\n')}\n}`;
    }
    if (!originals.size) {
      return transformed;
    }
    // Indenting a continued string would insert spaces into the family name.
    const restored = parseCss(transformed);
    restored.walkDecls((node) => {
      node.value = originals.get(node.value) ?? node.value;
    });
    return restored.toString();
  } catch {
    return undefined;
  }
}
