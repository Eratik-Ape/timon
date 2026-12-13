
<!-- Generated file. Do not edit by hand. Run npm run gen:sdk. -->

# Type Alias: PluginMcpServerDecl

> **PluginMcpServerDecl** = `object`

API 26 — a remote MCP server the plugin may ask to attach to an agent (needs
`mcp:attach`). `url` is a public `http(s)` endpoint without credentials,
a query or a fragment. Timon checks the address at approval and at each launch.

## Properties

### id

> **id**: `string`

***

### name?

> `optional` **name?**: `string`

***

### url

> **url**: `string`

***

### why?

> `optional` **why?**: `string`
