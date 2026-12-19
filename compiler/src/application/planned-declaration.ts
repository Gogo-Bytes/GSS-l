import type { PhysicalDeclaration } from './compatibility-transformer.js';
import type { ParsedCondition, SourceSpan } from '../domain/parsed-stylesheet.js';
import type { PureDeclarationIdentity } from '../domain/readable-name.js';

export type PlannedDeclaration = {
  kind: 'pure-atom' | 'contextual-atom';
  identity: PureDeclarationIdentity;
  className: string;
  orderKey?: string;
  selector: string;
  wrappers?: readonly ParsedCondition[];
  layer?: string | null;
  relationRank?: number;
  physicalDeclarations?: readonly PhysicalDeclaration[];
  declarationOffsets?: readonly number[];
  source: SourceSpan;
};
