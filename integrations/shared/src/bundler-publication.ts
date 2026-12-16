import type { CandidateSnapshot } from './candidate-snapshot.js';

const dependencyKeys = ['fileDependencies', 'contextDependencies', 'missingDependencies'] as const;
export type ProcessingDependencies = Record<(typeof dependencyKeys)[number], Iterable<string>>;

const emptyDependencies = () => ({
  fileDependencies: new Set<string>(),
  contextDependencies: new Set<string>(),
  missingDependencies: new Set<string>()
});

export type BundlerCompilationLike = {
  readonly errors: readonly unknown[];
  readonly fileDependencies: { add(file: string): void };
  readonly contextDependencies: { add(file: string): void };
  readonly missingDependencies: { add(file: string): void };
};

export type BundlerPublicationCompiler<C extends BundlerCompilationLike> = {
  readonly hooks: {
    readonly thisCompilation: { tap(name: string, fn: (compilation: C) => void): void };
    readonly afterEmit: { tap(name: string, fn: (compilation: C) => void): void };
    readonly done: { tap(name: string, fn: (stats: { compilation: C }) => void): void };
  };
};

/** Internal host lifecycle. Candidate preparation is not publication, even when CSS processing passed. */
export function installBundlerPublication<C extends BundlerCompilationLike>(
  compiler: BundlerPublicationCompiler<C>,
  installNoEmitOnErrors: () => void
) {
  const name = 'GssPublication';
  let published: CandidateSnapshot | undefined;
  let retained = emptyDependencies();
  const rounds = new WeakMap<
    C,
    {
      candidate?: CandidateSnapshot;
      emitted: boolean;
      dependencies: ReturnType<typeof emptyDependencies>;
    }
  >();

  installNoEmitOnErrors();

  compiler.hooks.thisCompilation.tap(name, (compilation) => {
    rounds.set(compilation, { emitted: false, dependencies: emptyDependencies() });
  });
  compiler.hooks.afterEmit.tap(name, (compilation) => {
    const round = rounds.get(compilation);
    if (round) {
      round.emitted = true;
    }
  });
  compiler.hooks.done.tap(name, ({ compilation }) => {
    const round = rounds.get(compilation);
    if (!round) {
      return;
    }
    if (round.emitted && !compilation.errors.length && round.candidate) {
      published = round.candidate;
      retained = round.dependencies;
    } else {
      // A processor may throw before returning its dependency messages. Keep recovery inputs,
      // including newly discovered failed inputs, until a complete successful build replaces them.
      for (const key of dependencyKeys) {
        for (const id of round.dependencies[key]) {
          retained[key].add(id);
        }
        for (const id of retained[key]) {
          compilation[key].add(id);
        }
      }
    }
    rounds.delete(compilation);
  });

  return {
    get published() {
      return published;
    },
    stage(compilation: C, candidate: CandidateSnapshot) {
      const round = rounds.get(compilation);
      if (!round) {
        throw new Error('GSS candidate belongs to an inactive compilation.');
      }
      round.candidate = candidate;
    },
    registerDependencies(compilation: C, dependencies: ProcessingDependencies) {
      const round = rounds.get(compilation);
      if (!round) {
        throw new Error('GSS dependencies belong to an inactive compilation.');
      }
      for (const key of dependencyKeys) {
        for (const id of dependencies[key]) {
          round.dependencies[key].add(id);
          compilation[key].add(id);
        }
      }
    }
  };
}
