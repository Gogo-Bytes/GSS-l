import type { ScopeNodeSchema } from '../public-types.js';

export const scopeClassField = '$class';

export type MutableScopeNode = {
  classNames: Set<string>;
  referenceMarkers?: Set<string>;
  targets: Map<string, MutableScopeNode>;
};

export function ensureScopePath(
  roots: Map<string, MutableScopeNode>,
  path: readonly string[]
): MutableScopeNode {
  let siblings = roots;
  let current: MutableScopeNode | undefined;
  for (const name of path) {
    current = siblings.get(name) ?? { classNames: new Set(), targets: new Map() };
    siblings.set(name, current);
    siblings = current.targets;
  }
  if (!current) {
    throw new Error('GSS invariant: selector path must not be empty.');
  }
  return current;
}

export function addClassReference(
  roots: Map<string, MutableScopeNode>,
  name: string,
  marker: string
): void {
  const scope = ensureScopePath(roots, [name]);
  (scope.referenceMarkers ??= new Set()).add(marker);
}

export function toScopeExports(
  roots: ReadonlyMap<string, MutableScopeNode>,
  identities?: ReadonlyMap<string, string>
): Record<string, ScopeNodeSchema> {
  const compare = (a: string, b: string) => {
    const left = identities?.get(a) ?? a;
    const right = identities?.get(b) ?? b;
    return left < right ? -1 : left > right ? 1 : 0;
  };
  // Native selectors see the final class of every path. Declaration and relation
  // markers belong only to the paths selected by the planner.
  function build(nodes: ReadonlyMap<string, MutableScopeNode>): Record<string, ScopeNodeSchema> {
    return Object.fromEntries(
      Array.from(nodes, ([name, scope]) => {
        const references = roots.get(name)?.referenceMarkers ?? [];
        return [
          name,
          {
            selfClassName: [...scope.classNames, ...references].sort(compare).join(' '),
            targets: build(scope.targets)
          }
        ];
      })
    );
  }
  return build(roots);
}

const reservedBindings = new Set([
  'await',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'debugger',
  'default',
  'delete',
  'do',
  'else',
  'enum',
  'export',
  'extends',
  'false',
  'finally',
  'for',
  'function',
  'if',
  'import',
  'in',
  'instanceof',
  'new',
  'null',
  'return',
  'super',
  'switch',
  'this',
  'throw',
  'true',
  'try',
  'typeof',
  'var',
  'void',
  'while',
  'with',
  'yield',
  'implements',
  'interface',
  'let',
  'package',
  'private',
  'protected',
  'public',
  'static',
  'arguments',
  'eval'
]);

export function renderModuleCode(exports: Readonly<Record<string, ScopeNodeSchema>>): string {
  const names = Object.keys(exports).sort();
  const authoredNames = new Set(names);
  const bindings = names.map((name, index) => {
    if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) && !reservedBindings.has(name)) {
      return { name, binding: name };
    }
    let binding = `__gss_scope_${index}`;
    while (authoredNames.has(binding)) {
      binding += '_';
    }
    return { name, binding };
  });
  const declarations = bindings.map(
    ({ name, binding }) => `const ${binding} = ${renderScopeObject(exports[name]!)};`
  );
  const exported = bindings.map(({ name, binding }) =>
    name === binding ? name : `${JSON.stringify(name)}: ${binding}`
  );
  declarations.push(`export default { ${exported.join(', ')} };`);
  return `${declarations.join('\n')}\n`;
}

function renderScopeObject(scope: ScopeNodeSchema): string {
  const fields = [`${scopeClassField}: ${JSON.stringify(scope.selfClassName)}`];
  for (const name of Object.keys(scope.targets).sort()) {
    const key = name === '__proto__' ? `[${JSON.stringify(name)}]` : JSON.stringify(name);
    fields.push(`${key}: ${renderScopeObject(scope.targets[name]!)}`);
  }
  return `{ ${fields.join(', ')} }`;
}
