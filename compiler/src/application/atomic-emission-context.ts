import type { planFixedModuleOrder } from '../domain/fixed-module-ranks.js';
import type { identifyDeclarationValue } from './asset-values.js';
import type { ParsedDeclaration } from '../domain/parsed-stylesheet.js';
import type { MutableScopeNode } from './scope-exports.js';
import type { NameAllocatorPort } from './name-allocator.js';
import type { PlannedDeclaration } from './planned-declaration.js';

/** Shared state for already-admitted atomic emission. It carries decisions;
 * individual emitters retain their own relation and marker semantics. */
export type AtomicEmissionContext = {
  rules: PlannedDeclaration[];
  moduleId: string;
  valueFor(declaration: ParsedDeclaration): ReturnType<typeof identifyDeclarationValue> | undefined;
  nameAllocator: NameAllocatorPort;
  roots: Map<string, MutableScopeNode>;
  moduleOrder: ReturnType<typeof planFixedModuleOrder>;
};
