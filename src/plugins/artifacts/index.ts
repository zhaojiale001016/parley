import { registerArtifactType } from "./registry.js";
import { markdownPlugin } from "./markdown.js";
import { jsonSchemaPlugin } from "./jsonschema.js";
import { openapiPlugin } from "./openapi.js";

export function registerBuiltinPlugins(): void {
  registerArtifactType(markdownPlugin);
  registerArtifactType(jsonSchemaPlugin);
  registerArtifactType(openapiPlugin);
}
export { registerArtifactType, getArtifactType, listArtifactTypes } from "./registry.js";
