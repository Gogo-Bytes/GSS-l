import type {
  ParsedGlobalResource,
  ParsedGlobalStyleRule,
  ParsedRawAtRuleBlock,
  ParsedStyleRule
} from '../domain/parsed-stylesheet.js';
import type { GssDiagnostic } from '../public-types.js';

export type ParsedStylesheet = {
  rules: readonly ParsedStyleRule[];
  globalRules?: readonly ParsedGlobalStyleRule[];
  rawAtRules?: readonly ParsedRawAtRuleBlock[];
  declaredLayers?: readonly string[];
  externalClassNames?: readonly string[];
  resources: readonly ParsedGlobalResource[];
  diagnostics: readonly GssDiagnostic[];
};

export type CssParserPort = {
  parseStylesheet(id: string, source: string, moduleId?: string): ParsedStylesheet;
};
