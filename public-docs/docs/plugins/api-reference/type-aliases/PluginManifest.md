
<!-- Generated file. Do not edit by hand. Run npm run gen:sdk. -->

# Type Alias: PluginManifest

> **PluginManifest** = `object`

A plugin manifest once read: `kind` is always a list, deduced when the
package omits it.

## Properties

### apiVersion

> **apiVersion**: `number`

***

### author?

> `optional` **author?**: `string`

***

### backends?

> `optional` **backends?**: `unknown`[]

***

### client?

> `optional` **client?**: `object`

#### external

> **external**: `string`[]

#### mode

> **mode**: `"esm"` \| `"iframe"`

#### slots

> **slots**: `string`[]

***

### contains

> **contains**: `string`[]

***

### cover?

> `optional` **cover?**: `string`

***

### declares

> **declares**: `Record`\<`string`, `"single"` \| `"list"` \| `"keyed"`\>

***

### description?

> `optional` **description?**: `string`

***

### dictation?

> `optional` **dictation?**: [`PluginDictationDecl`](PluginDictationDecl.md)

***

### google?

> `optional` **google?**: [`PluginGoogleDecl`](PluginGoogleDecl.md)

API 22 — the Google scopes `ctx.google` may ask for, and why. Requires `google:use`.

***

### http?

> `optional` **http?**: [`PluginHttpDecl`](PluginHttpDecl.md)

***

### icon?

> `optional` **icon?**: `string`

***

### id

> **id**: `string`

***

### kind

> **kind**: (`"widget"` \| `"page"` \| `"island"` \| `"overlay"` \| `"theme"` \| `"composer"` \| `"layout"` \| `"behavior"` \| `"provider"` \| `"dictation"` \| `"bundle"` \| `"team"`)[]

***

### label?

> `optional` **label?**: `string`

***

### license

> **license**: `object`

#### required

> **required**: `boolean`

***

### listens?

> `optional` **listens?**: `string`[]

API 22 — business events of other plugins listened to (`ctx.businessEvents.on`), full names `<plugin>:<name>@<version>`. Requires `events:listen`.

***

### mascot?

> `optional` **mascot?**: [`PluginMascotDecl`](PluginMascotDecl.md)

***

### mcpServers?

> `optional` **mcpServers?**: [`PluginMcpServerDecl`](PluginMcpServerDecl.md)[]

API 26 — remote MCP servers `ctx.permissions.request` may ask to attach to an agent. Requires `mcp:attach`.

***

### migrations?

> `optional` **migrations?**: `string`

API 15 — folder of the package holding the migrations of `ctx.sql` (`NNN-name.sql`). Requires `storage:sql`.

***

### modifies

> **modifies**: `string`[]

***

### permissions

> **permissions**: [`PluginPermission`](PluginPermission.md)[]

***

### provider?

> `optional` **provider?**: `object`

#### backends?

> `optional` **backends?**: `unknown`[]

#### binaries

> **binaries**: `object`[]

#### credentialDirs

> **credentialDirs**: `string`[]

Folders of the home (relative, no `..`, never the user's own key stores) the provider's CLI keeps its
sign-in in. At most 16 for the whole plugin; more than 4 needs `apiVersion: 20`.

#### osCredentials

> **osCredentials**: `object`[]

***

### route?

> `optional` **route?**: `string`

***

### routes?

> `optional` **routes?**: `PluginRoutesDecl`

API 15 — routes reachable without a session, under the plugin prefix. Requires `http:public`.

***

### screenshots

> **screenshots**: `string`[]

***

### secrets?

> `optional` **secrets?**: [`PluginSecretDecl`](PluginSecretDecl.md)[]

***

### settings

> **settings**: [`PluginSetting`](PluginSetting.md)[]

***

### standalone?

> `optional` **standalone?**: [`PluginStandaloneDecl`](PluginStandaloneDecl.md)

API 30 — `kind: page` only: the page installed as an app of the system.

***

### team?

> `optional` **team?**: `object`

API 21 — `kind: team` only: the package file holding its `timon-agent-import` document.

#### manifest

> **manifest**: `string`

***

### webhooks?

> `optional` **webhooks?**: [`PluginWebhookDecl`](PluginWebhookDecl.md)[]
