import { matchesOwnedTarget } from '../domain/ownership-path.js';
import type { NameAllocatorPort } from './name-allocator.js';
import type { ScopeNodeSchema } from '../public-types.js';

export const scopeClassField = '$class';

export type MutableScopeNode = {
  classNames: Set<string>;
  marker?: string;
  inheritedAtoms?: Set<string>;
  targets: Map<string, MutableScopeNode>;
};

export function ensureScopePath(
  roots: Map<string, MutableScopeNode>,
  path: readonly string[]
): MutableScopeNode {
  let siblings = roots;
  let current: MutableScopeNode | undefined;
  for (const name of path) {
    current = siblings.get(name) ?? {
      classNames: new Set(),
      targets: new Map()
    };
    siblings.set(name, current);
    siblings = current.targets;
  }
  if (!current) {
    throw new Error('GSS invariant: selector path must not be empty.');
  }
  return current;
}

export function bindClassMarker(
  roots: Map<string, MutableScopeNode>,
  moduleId: string,
  allocator: NameAllocatorPort,
  path: readonly string[]
): string {
  const scope = ensureScopePath(roots, path);
  return (scope.marker ??= allocator.createClassMarker(moduleId, path.at(-1)!));
}

function indexBindings(roots: ReadonlyMap<string, MutableScopeNode>) {
  const markers = new Map<string, string>();
  const inherited = new Map<string, { path: readonly string[]; atoms: Set<string> }[]>();
  function visit(nodes: ReadonlyMap<string, MutableScopeNode>, prefix: readonly string[]) {
    for (const [name, scope] of nodes) {
      const path = [...prefix, name];
      if (scope.marker) {
        markers.set(name, scope.marker);
      }
      if (scope.inheritedAtoms) {
        const group = inherited.get(name) ?? [];
        group.push({ path, atoms: scope.inheritedAtoms });
        inherited.set(name, group);
      }
      visit(scope.targets, path);
    }
  }
  visit(roots, []);
  return { markers, inherited };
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
  const { markers, inherited } = indexBindings(roots);
  function build(
    nodes: ReadonlyMap<string, MutableScopeNode>,
    prefix: readonly string[]
  ): Record<string, ScopeNodeSchema> {
    return Object.fromEntries(
      Array.from(nodes, ([name, scope]) => {
        const path = [...prefix, name];
        const classes = new Set(scope.classNames);
        const marker = markers.get(name);
        if (marker) {
          classes.add(marker);
        }
        for (const source of inherited.get(name) ?? []) {
          if (matchesOwnedTarget(source.path, path)) {
            for (const atom of source.atoms) {
              classes.add(atom);
            }
          }
        }
        return [
          name,
          {
            selfClassName: [...classes].sort(compare).join(' '),
            targets: build(scope.targets, path)
          }
        ];
      })
    );
  }
  return build(roots, []);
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
