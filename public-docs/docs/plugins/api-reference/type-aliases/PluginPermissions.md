
<!-- Generated file. Do not edit by hand. Run npm run gen:sdk. -->

# Type Alias: PluginPermissions

> **PluginPermissions** = readonly [`PluginPermission`](PluginPermission.md)[] & `object`

## Type Declaration

### request()

> **request**(`input`): `Promise`\<[`PluginPermissionRequestResult`](PluginPermissionRequestResult.md)\>

API 26. Ask a superadmin to allow mission spawning, a declared HTTP host,
or a declared MCP server for one agent. The reason is a single line of
up to 300 characters.
Returns immediately: retry when the operator has decided. A pending
request has a stable id. A grant leaves the operation's own checks in place.
Malformed input and undeclared permissions reject the promise.

#### Parameters

##### input

[`PluginPermissionRequestInput`](PluginPermissionRequestInput.md)

#### Returns

`Promise`\<[`PluginPermissionRequestResult`](PluginPermissionRequestResult.md)\>
