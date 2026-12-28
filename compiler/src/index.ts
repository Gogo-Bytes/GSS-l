export type {
  GssSourceAdapter,
  SourceAdapterDiagnostic,
  SourceMapArtifact
} from './application/source-adapter.js';
export { createGssCompilerSession, discoverStylesheetAssets } from './compiler.js';
export type {
  FinalizedGssSnapshot,
  FinalizeGssOptions,
  GssAssetDependency,
  GssAssetDiscovery,
  GssAssetReference,
  GssCompilerConfig,
  GssCompilerSession,
  GssDiagnostic,
  GssManifestOrigin,
  GssSourceRange,
  ReplaceStylesheetInput,
  ReplaceStylesheetResult,
  ScopeNodeSchema,
  ScopeSchema,
  StyleModuleArtifact
} from './public-types.js';
