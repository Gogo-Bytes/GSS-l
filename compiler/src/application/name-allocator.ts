import { createHash } from 'node:crypto';
import {
  createReadableAtomicName,
  createReadableScopeMarker,
  type PureDeclarationIdentity
} from '../domain/readable-name.js';
import type { GssCompilerConfig } from '../public-types.js';

export type NameAllocatorPort = {
  readonly identities?: ReadonlyMap<string, string>;
  reserveExternalName(name: string): void;
  createClassMarker(moduleId: string, name: string): string;
  createAtomicName(identity: PureDeclarationIdentity): string;
};

export type NameAllocator = NameAllocatorPort & {
  readonly identities: ReadonlyMap<string, string>;
  collision: string | undefined;
};

export function shortDigest(identity: string): string {
  return createHash('sha256').update(identity).digest().subarray(0, 6).toString('base64url');
}

function label(value: string): string {
  return (
    value
      .replace(/[^a-zA-Z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'value'
  );
}

/** One candidate contribution owns its registry; failed preparations never reserve names. */
export function createDefaultNameAllocator(
  mode: GssCompilerConfig['namingMode'] = 'development',
  digest: (identity: string) => string = shortDigest
): NameAllocator {
  if (mode !== 'development' && mode !== 'production') {
    throw new TypeError('Invalid GSS namingMode.');
  }
  const identities = new Map<string, string>();
  const allocated = new Map<string, string>();
  const allocate = (identity: string, readable: string) => {
    const existing = allocated.get(identity);
    if (existing !== undefined) {
      return existing;
    }
    const suffix = digest(identity);
    const name = mode === 'production' ? `g${suffix}` : `g-${readable}-${suffix}`;
    const previous = identities.get(name);
    if (previous !== undefined && previous !== identity) {
      allocator.collision = name;
    } else {
      identities.set(name, identity);
    }
    allocated.set(identity, name);
    return name;
  };
  const allocator: NameAllocator = {
    identities,
    collision: undefined,
    reserveExternalName(name) {
      const identity = `external:${name}`;
      const previous = identities.get(name);
      if (previous !== undefined && previous !== identity) {
        allocator.collision = name;
      } else {
        identities.set(name, identity);
      }
    },
    createClassMarker: (moduleId, name) =>
      allocate(createReadableScopeMarker(moduleId, name), 'scope'),
    createAtomicName(identity) {
      const canonical = createReadableAtomicName({
        ...identity,
        ...(identity.stateMarkers
          ? { stateMarkers: identity.stateMarkers.map((name) => identities.get(name) ?? name) }
          : {})
      });
      return allocate(canonical, `${label(identity.property)}-${label(identity.value)}`);
    }
  };
  return allocator;
}
