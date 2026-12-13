
<!-- Generated file. Do not edit by hand. Run npm run gen:sdk. -->

# Type Alias: PluginPermissionRequestInput

> **PluginPermissionRequestInput** = `object` & \{ `host?`: `never`; `permission`: `"missions:spawn"`; \} \| \{ `host`: `string`; `permission`: `"http:outbound"`; \} \| \{ `agent`: `string`; `permission`: `"mcp:attach"`; `server`: `string`; \}

A runtime request for a permission already declared in the manifest (API 26).
`mcp:attach` names a server of the manifest's `mcpServers` by its `id` and
the agent, by name, that would load it.

## Type Declaration

### reason

> **reason**: `string`
