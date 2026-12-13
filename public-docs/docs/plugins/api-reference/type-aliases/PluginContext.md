
<!-- Generated file. Do not edit by hand. Run npm run gen:sdk. -->

# Type Alias: PluginContext

> **PluginContext** = `object`

## Properties

### accountProvider

> **accountProvider**: [`PluginAccountProvider`](PluginAccountProvider.md)

API 15 — adds accounts and opens their sessions. Requires the sensitive `accounts:provision`; signed plugins only.

***

### agents

> **agents**: `object`

Timon agents, `agents:read` (list) / `agents:manage` (list, create,
update). In a request the caller needs the same right on his account; an
anonymous request is refused. A job acts as `plugin:<id>`: it lists and
updates only the agents this plugin created. `list` gives identity only
(no directory, prompt, tools or MCP servers); `update` reaches only the
agents this plugin created, unless the caller is a superadmin. Errors of
the input carry a `code` (`PluginAgentErrorCode`).

#### docs

> **docs**: `object`

Identity documents (`SOUL.md`, any `*.md` at the agent's root), API 10,
`agents:docs:read` / `agents:docs:write` — sensitive: they are the
agent's instructions. Only the agents this plugin created, even for a
request (superadmin caller aside).

##### docs.get()

> **get**(`agent`, `file`): `Promise`\<`string` \| `null`\>

###### Parameters

###### agent

`string`

###### file

`string`

###### Returns

`Promise`\<`string` \| `null`\>

##### docs.list()

> **list**(`agent`): `Promise`\<[`PluginAgentDoc`](PluginAgentDoc.md)[]\>

###### Parameters

###### agent

`string`

###### Returns

`Promise`\<[`PluginAgentDoc`](PluginAgentDoc.md)[]\>

##### docs.put()

> **put**(`agent`, `file`, `content`): `Promise`\<[`PluginAgentDoc`](PluginAgentDoc.md)\>

###### Parameters

###### agent

`string`

###### file

`string`

###### content

`string`

###### Returns

`Promise`\<[`PluginAgentDoc`](PluginAgentDoc.md)\>

##### docs.rm()

> **rm**(`agent`, `file`): `Promise`\<`boolean`\>

###### Parameters

###### agent

`string`

###### file

`string`

###### Returns

`Promise`\<`boolean`\>

#### teams

> **teams**: `object`

Teams of bots (API 15): `list` with `agents:read`, `create` and
`delete` with `agents:manage`. A request sees the teams of the caller's
account (all for a superadmin); a job only the teams no account owns. An
agent joins one through the `team` field of `create` / `update`.
`delete` answers `false` for a team the caller does not see; its members
are put back outside any team, and a team holding an agent this plugin
did not create is `forbidden` (superadmin caller aside).

##### teams.create()

> **create**(`input`): `Promise`\<[`PluginTeam`](PluginTeam.md)\>

###### Parameters

###### input

[`PluginTeamInput`](PluginTeamInput.md)

###### Returns

`Promise`\<[`PluginTeam`](PluginTeam.md)\>

##### teams.delete()

> **delete**(`teamId`): `Promise`\<`boolean`\>

###### Parameters

###### teamId

`string`

###### Returns

`Promise`\<`boolean`\>

##### teams.list()

> **list**(): `Promise`\<[`PluginTeam`](PluginTeam.md)[]\>

###### Returns

`Promise`\<[`PluginTeam`](PluginTeam.md)[]\>

#### create()

> **create**(`input`): `Promise`\<[`PluginAgent`](PluginAgent.md)\>

##### Parameters

###### input

[`PluginAgentInput`](PluginAgentInput.md)

##### Returns

`Promise`\<[`PluginAgent`](PluginAgent.md)\>

#### delete()

> **delete**(`name`, `options?`): `Promise`\<`boolean`\>

API 10, `agents:manage`, and like `update` only the agents this plugin
created (superadmin caller aside). The main orchestrator is never removed
(`conflict`); a name taken is a `conflict` on `rename`, whose new name
follows the rules of `create`. `memoryScope` is a field of `update`.
The agent goes to the agent trash when it is on; `{ purge: true }`
(API 15) removes it for good, and only an agent this plugin created
(`forbidden` otherwise, a superadmin caller included).

##### Parameters

###### name

`string`

###### options?

[`PluginAgentDeleteOptions`](PluginAgentDeleteOptions.md)

##### Returns

`Promise`\<`boolean`\>

#### export()

> **export**(`name`): `Promise`\<[`PluginAgentExport`](PluginAgentExport.md)\>

The portable definition of an agent (API 15, `agents:export` —
sensitive): its prompt, identity documents, settings, skills, MCP
servers, team, picture and routines, to recreate it on another Timon.
Any agent the caller's account may read (`agents:read` or
`agents:manage`), not only this plugin's; a job is refused, so an
export always has an account behind it. Never a secret, token, log,
transcript or memory file. `not_found` for an unknown or ephemeral agent.

##### Parameters

###### name

`string`

##### Returns

`Promise`\<[`PluginAgentExport`](PluginAgentExport.md)\>

#### list()

> **list**(): `Promise`\<[`PluginAgent`](PluginAgent.md)[]\>

##### Returns

`Promise`\<[`PluginAgent`](PluginAgent.md)[]\>

#### rename()

> **rename**(`name`, `newName`): `Promise`\<[`PluginAgent`](PluginAgent.md)\>

##### Parameters

###### name

`string`

###### newName

`string`

##### Returns

`Promise`\<[`PluginAgent`](PluginAgent.md)\>

#### setAvatar()

> **setAvatar**(`name`, `avatar`): `Promise`\<`string` \| `null`\>

The picture's URL, or `null` once removed.

##### Parameters

###### name

`string`

###### avatar

`AgentAvatarInput`

##### Returns

`Promise`\<`string` \| `null`\>

#### update()

> **update**(`name`, `patch`): `Promise`\<[`PluginAgent`](PluginAgent.md)\>

##### Parameters

###### name

`string`

###### patch

[`PluginAgentPatch`](PluginAgentPatch.md)

##### Returns

`Promise`\<[`PluginAgent`](PluginAgent.md)\>

***

### backendAccounts

> **backendAccounts**: `object`

Who may use which subscription account (`timon backend-account`).

#### grant()

> **grant**(`accountId`, `userIds`): `Promise`\<[`PluginBackendAccount`](PluginBackendAccount.md)\>

##### Parameters

###### accountId

`string`

###### userIds

`string`[]

##### Returns

`Promise`\<[`PluginBackendAccount`](PluginBackendAccount.md)\>

#### list()

> **list**(): `Promise`\<[`PluginBackendAccount`](PluginBackendAccount.md)[]\>

##### Returns

`Promise`\<[`PluginBackendAccount`](PluginBackendAccount.md)[]\>

#### revoke()

> **revoke**(`accountId`, `userIds`): `Promise`\<[`PluginBackendAccount`](PluginBackendAccount.md)\>

##### Parameters

###### accountId

`string`

###### userIds

`string`[]

##### Returns

`Promise`\<[`PluginBackendAccount`](PluginBackendAccount.md)\>

***

### backends

> **backends**: `object`

LLM providers, permission `backends:register`.

`registerProfile` is the common case: another endpoint served by a CLI the
product already speaks (a profile, zero parsing). `registerDialect` is for
a genuinely different protocol. Either way the daemon keeps what makes it
the daemon: it spawns the process itself, the binary a plugin CHOOSES goes
through the `host:exec` allowlist, and everything is withdrawn when the
plugin unloads — a task aimed at a departed backend is then refused by
`isBackendName`, not dispatched into the void.

Credentials: a plugin resolves them itself (`ctx.secrets`, `ctx.settings`)
inside a FUNCTION given as `env`, called at each mission launch — nothing
is captured at registration, so a rotated key or a short-lived token is
seen by the next mission. A plain record is for fixed non-secret values.
The daemon also calls that function OUTSIDE a launch, dropping the result,
to decide whether the profile is offered: while it throws, the backend is
inactive. Register unconditionally and throw when the key is missing.
`envFrom` / `requiredEnv` / vault references, which read the daemon's own
state, are not part of what a plugin may declare.

A profile on the official Codex provider (any provider the release ships
that serves the OpenAI Responses API) launches that provider's CLI for the
plugin only as a Responses profile (API 28): no `cmd`, a `providerConfig`
with `wireApi: 'responses'`, and an `env` function that returns only the
variable `providerConfig.envKey` names. The daemon's errors and logs never
quote what the function returned or threw. A profile that would run `claude`
or `codex` otherwise throws at registration from API 28 on.

A `RemoteDialect` (`transport: 'remote'`, API 7) spawns nothing: no binary,
so no allowlist to pass. Its driver reaches the agent with `ctx.fetch`,
under `http:outbound` and `pluginPolicy.http`, like any other plugin call.

#### list()

> **list**(): `Promise`\<[`PluginBackendCatalog`](PluginBackendCatalog.md)\>

The backends and models available right now (API 10, `backends:read`),
as `GET /api/backends/catalog` answers the caller: a request sees the
subscription accounts on its access list, a job none.

##### Returns

`Promise`\<[`PluginBackendCatalog`](PluginBackendCatalog.md)\>

#### registerDialect()

> **registerDialect**(`id`, `dialect`): () => `void`

##### Parameters

###### id

`string`

###### dialect

[`Dialect`](../interfaces/Dialect.md) \| [`RemoteDialect`](RemoteDialect.md)

##### Returns

() => `void`

#### registerProfile()

> **registerProfile**(`profile`): () => `void`

##### Parameters

###### profile

[`RegisteredProfile`](RegisteredProfile.md)

##### Returns

() => `void`

***

### backup

> **backup**: `object`

`backup:read` / `backup:manage`. `status` and `enable` are a superadmin's request, or a job; there is no `disable`.

#### enable()

> **enable**(): `Promise`\<[`PluginBackupStatus`](PluginBackupStatus.md)\>

##### Returns

`Promise`\<[`PluginBackupStatus`](PluginBackupStatus.md)\>

#### status()

> **status**(): `Promise`\<[`PluginBackupStatus`](PluginBackupStatus.md)\>

##### Returns

`Promise`\<[`PluginBackupStatus`](PluginBackupStatus.md)\>

***

### ~~browser~~

> **browser**: `object`

`browser:read` / `browser:manage`. The per-project container browsers this
listed, started and stopped were removed: `list` returns `[]`, `status`
and `stop` return `undefined`, `start` rejects with `unavailable`.

#### ~~list()~~

> **list**(): `Promise`\<[`PluginBrowserSession`](PluginBrowserSession.md)[]\>

##### Returns

`Promise`\<[`PluginBrowserSession`](PluginBrowserSession.md)[]\>

#### ~~start()~~

> **start**(`project`): `Promise`\<[`PluginBrowserSession`](PluginBrowserSession.md)\>

##### Parameters

###### project

`string`

##### Returns

`Promise`\<[`PluginBrowserSession`](PluginBrowserSession.md)\>

#### ~~status()~~

> **status**(`project`): `Promise`\<[`PluginBrowserSession`](PluginBrowserSession.md) \| `undefined`\>

##### Parameters

###### project

`string`

##### Returns

`Promise`\<[`PluginBrowserSession`](PluginBrowserSession.md) \| `undefined`\>

#### ~~stop()~~

> **stop**(`project`): `Promise`\<[`PluginBrowserSession`](PluginBrowserSession.md) \| `undefined`\>

##### Parameters

###### project

`string`

##### Returns

`Promise`\<[`PluginBrowserSession`](PluginBrowserSession.md) \| `undefined`\>

#### Deprecated

No project has a browser of its own any more; the built-in
browser is reached through browser profiles.

***

### browserAnnotations

> **browserAnnotations**: `object`

`browser:annotations:read` / `browser:annotations:write` (API 13, both sensitive): the
annotations of the built-in browser. Inside the owner's request only — a job
reads nothing, another account's annotation answers like a missing one. `get` returns the
comment (the user's) and what the page said (untrusted); `resolve` closes one with a summary
or a reason; `setRef` links one outside object. Sending a batch to an agent stays the user's.

#### delete()

> **delete**(`id`): `Promise`\<`boolean`\>

##### Parameters

###### id

`string`

##### Returns

`Promise`\<`boolean`\>

#### findByRef()

> **findByRef**(`provider`, `ref`): `Promise`\<`Readonly`\<`Omit`\<`BrowserAnnotationMetadata`, `"ownerUserId"` \| `"thumbnailBytes"`\>\> \| `undefined`\>

##### Parameters

###### provider

`string`

###### ref

`string`

##### Returns

`Promise`\<`Readonly`\<`Omit`\<`BrowserAnnotationMetadata`, `"ownerUserId"` \| `"thumbnailBytes"`\>\> \| `undefined`\>

#### get()

> **get**(`id`): `Promise`\<[`PluginBrowserAnnotationDetail`](PluginBrowserAnnotationDetail.md) \| `undefined`\>

##### Parameters

###### id

`string`

##### Returns

`Promise`\<[`PluginBrowserAnnotationDetail`](PluginBrowserAnnotationDetail.md) \| `undefined`\>

#### list()

> **list**(`filter?`): `Promise`\<`Readonly`\<`Omit`\<`BrowserAnnotationMetadata`, `"ownerUserId"` \| `"thumbnailBytes"`\>\>[]\>

##### Parameters

###### filter?

[`PluginBrowserAnnotationFilter`](PluginBrowserAnnotationFilter.md)

##### Returns

`Promise`\<`Readonly`\<`Omit`\<`BrowserAnnotationMetadata`, `"ownerUserId"` \| `"thumbnailBytes"`\>\>[]\>

#### resolve()

> **resolve**(`id`, `resolution`): `Promise`\<`Readonly`\<`Omit`\<`BrowserAnnotationMetadata`, `"ownerUserId"` \| `"thumbnailBytes"`\>\>\>

##### Parameters

###### id

`string`

###### resolution

[`PluginBrowserAnnotationResolution`](PluginBrowserAnnotationResolution.md)

##### Returns

`Promise`\<`Readonly`\<`Omit`\<`BrowserAnnotationMetadata`, `"ownerUserId"` \| `"thumbnailBytes"`\>\>\>

#### setRef()

> **setRef**(`id`, `ref`): `Promise`\<`Readonly`\<`Omit`\<`BrowserAnnotationMetadata`, `"ownerUserId"` \| `"thumbnailBytes"`\>\>\>

##### Parameters

###### id

`string`

###### ref

`BrowserAnnotationExternalRef` \| `null`

##### Returns

`Promise`\<`Readonly`\<`Omit`\<`BrowserAnnotationMetadata`, `"ownerUserId"` \| `"thumbnailBytes"`\>\>\>

***

### browserRecordings

> **browserRecordings**: `object`

`browser:recordings:read` / `browser:recordings:write` (API 13, both sensitive): the
recordings of the built-in browser. Inside the owner's request only — a job
reads nothing, another account's recording answers like a missing one. `patch` applies
review edits, destructive for masked values; `setRef` links one outside object.

#### delete()

> **delete**(`id`): `Promise`\<`boolean`\>

##### Parameters

###### id

`string`

##### Returns

`Promise`\<`boolean`\>

#### findByRef()

> **findByRef**(`provider`, `ref`): `Promise`\<`Readonly`\<`Omit`\<`BrowserRecordingMetadata`, `"ownerUserId"`\>\> \| `undefined`\>

##### Parameters

###### provider

`string`

###### ref

`string`

##### Returns

`Promise`\<`Readonly`\<`Omit`\<`BrowserRecordingMetadata`, `"ownerUserId"`\>\> \| `undefined`\>

#### get()

> **get**(`id`): `Promise`\<[`PluginBrowserRecordingDetail`](PluginBrowserRecordingDetail.md) \| `undefined`\>

##### Parameters

###### id

`string`

##### Returns

`Promise`\<[`PluginBrowserRecordingDetail`](PluginBrowserRecordingDetail.md) \| `undefined`\>

#### list()

> **list**(`filter?`): `Promise`\<`Readonly`\<`Omit`\<`BrowserRecordingMetadata`, `"ownerUserId"`\>\>[]\>

##### Parameters

###### filter?

###### profileId?

`string`

##### Returns

`Promise`\<`Readonly`\<`Omit`\<`BrowserRecordingMetadata`, `"ownerUserId"`\>\>[]\>

#### patch()

> **patch**(`id`, `ops`): `Promise`\<[`PluginBrowserRecordingDetail`](PluginBrowserRecordingDetail.md)\>

##### Parameters

###### id

`string`

###### ops

readonly [`PluginBrowserRecordingOp`](PluginBrowserRecordingOp.md)[]

##### Returns

`Promise`\<[`PluginBrowserRecordingDetail`](PluginBrowserRecordingDetail.md)\>

#### setRef()

> **setRef**(`id`, `ref`): `Promise`\<`Readonly`\<`Omit`\<`BrowserRecordingMetadata`, `"ownerUserId"`\>\>\>

##### Parameters

###### id

`string`

###### ref

`BrowserRecordingExternalRef` \| `null`

##### Returns

`Promise`\<`Readonly`\<`Omit`\<`BrowserRecordingMetadata`, `"ownerUserId"`\>\>\>

***

### businessEvents

> **businessEvents**: [`PluginBusinessEvents`](PluginBusinessEvents.md)

Versioned business events; the internal event bus remains read-only.

***

### chat

> **chat**: `ScopedChat`

What a plugin puts in a mission's conversation besides documents
(API 10): `showMedia` (`chat:media`) and `proposeCommand`
(`chat:command`, sensitive: the owner may paste it into their terminal).
Same identity rules as `layout`. Errors carry a `PluginLayoutErrorCode`.

***

### config

> `readonly` **config**: `Record`\<`string`, `unknown`\>

Plugin options from `timon.config.json → plugins[<id>]`.

***

### connections

> **connections**: [`PluginConnections`](PluginConnections.md)

***

### docs

> **docs**: `object`

`docs:read`. The user documentation of this installed version, offline.

#### read()

> **read**(`route`, `heading?`): `Promise`\<`string`\>

##### Parameters

###### route

`string`

###### heading?

`string`

##### Returns

`Promise`\<`string`\>

#### search()

> **search**(`query`, `options?`): `Promise`\<[`PluginDocHit`](PluginDocHit.md)[]\>

##### Parameters

###### query

`string`

###### options?

###### limit?

`number`

##### Returns

`Promise`\<[`PluginDocHit`](PluginDocHit.md)[]\>

***

### events

> **events**: `object`

Read-only events, `events:subscribe`. The task kinds (`task_created`,
`task_updated`, `task_assigned`, `task_deleted`, `task_unblocked`) also need
`kanban:read`: they carry the task, filtered by account like a read, with
the `origin` of the write; `task_updated` says what `changed` and what it
`previous`ly was, a status move included. `task_done` / `task_blocked` keep
their raw `{ taskId }` shape. The TO DO kinds (`todo_done`,
`todo_resolved`, `todo_deleted`) also need `todos:read`: they carry the
idea, filtered by account like a read, with the `origin` of the write.
The mission kinds (API 10) are filtered by the mission's owner the same
way: `mission_started` (with its `origin`), `turn_complete` and
`mission_title_changed` (title, its `source` rank, the `origin` of the
write) need `missions:read`; the transcript stream `event` (a complete row) and
`event_delta` (a live fragment) need `missions:transcript`.
Their handlers run one at a time per plugin, awaited, in event order.
`memory_rule_added` / `memory_rule_removed` (API 10) also need
`memory:read` and concern the rules THIS plugin wrote, whoever removes
them (`origin`); they run as the plugin itself.

#### on()

##### Call Signature

> **on**\<`K`\>(`kind`, `handler`): () => `void`

###### Type Parameters

###### K

`K` *extends* [`PluginTaskEventKind`](PluginTaskEventKind.md)

###### Parameters

###### kind

`K`

###### handler

(`ev`) => `void` \| `Promise`\<`void`\>

###### Returns

() => `void`

##### Call Signature

> **on**\<`K`\>(`kind`, `handler`): () => `void`

###### Type Parameters

###### K

`K` *extends* [`PluginTodoEventKind`](PluginTodoEventKind.md)

###### Parameters

###### kind

`K`

###### handler

(`ev`) => `void` \| `Promise`\<`void`\>

###### Returns

() => `void`

##### Call Signature

> **on**\<`K`\>(`kind`, `handler`): () => `void`

###### Type Parameters

###### K

`K` *extends* [`PluginUiDocumentEventKind`](PluginUiDocumentEventKind.md)

###### Parameters

###### kind

`K`

###### handler

(`ev`) => `void` \| `Promise`\<`void`\>

###### Returns

() => `void`

##### Call Signature

> **on**\<`K`\>(`kind`, `handler`): () => `void`

###### Type Parameters

###### K

`K` *extends* [`PluginQuestionEventKind`](PluginQuestionEventKind.md)

###### Parameters

###### kind

`K`

###### handler

(`ev`) => `void` \| `Promise`\<`void`\>

###### Returns

() => `void`

##### Call Signature

> **on**\<`K`\>(`kind`, `handler`): () => `void`

###### Type Parameters

###### K

`K` *extends* [`PluginMissionEventKind`](PluginMissionEventKind.md)

###### Parameters

###### kind

`K`

###### handler

(`ev`) => `void` \| `Promise`\<`void`\>

###### Returns

() => `void`

##### Call Signature

> **on**\<`K`\>(`kind`, `handler`): () => `void`

###### Type Parameters

###### K

`K` *extends* [`PluginMemoryEventKind`](PluginMemoryEventKind.md)

###### Parameters

###### kind

`K`

###### handler

(`ev`) => `void` \| `Promise`\<`void`\>

###### Returns

() => `void`

##### Call Signature

> **on**\<`K`\>(`kind`, `handler`): () => `void`

###### Type Parameters

###### K

`K` *extends* [`PluginProjectEventKind`](PluginProjectEventKind.md)

###### Parameters

###### kind

`K`

###### handler

(`ev`) => `void` \| `Promise`\<`void`\>

###### Returns

() => `void`

##### Call Signature

> **on**\<`K`\>(`kind`, `handler`): () => `void`

API 10: `agent_created`, `agent_updated`, `agent_deleted` also need `agents:read`; only the agents this plugin created.

###### Type Parameters

###### K

`K` *extends* [`PluginAgentEventKind`](PluginAgentEventKind.md)

###### Parameters

###### kind

`K`

###### handler

(`ev`) => `void` \| `Promise`\<`void`\>

###### Returns

() => `void`

##### Call Signature

> **on**\<`K`\>(`kind`, `handler`): () => `void`

Lifecycle of routines, triggers, pipelines and workflow runs (API 10),
each with its `origin` (`user`, `agent`, `plugin` or `system`): a write
this plugin made carries `{ kind: 'plugin', id: ctx.id }`. Needs
`events:subscribe` and a read permission of the entity (`routines:read`,
`triggers:read`, `pipelines:read`, `workflows:read`; the write/run ones
count). The final status of a workflow run is the `workflow_run` event.

###### Type Parameters

###### K

`K` *extends* [`PluginAutomationEventKind`](PluginAutomationEventKind.md)

###### Parameters

###### kind

`K`

###### handler

(`ev`) => `void` \| `Promise`\<`void`\>

###### Returns

() => `void`

##### Call Signature

> **on**\<`K`\>(`kind`, `handler`): () => `void`

API 13: `browser_recording_started|stopped|reviewed|learned|purged` also need
`browser:recordings:read`. Metadata only, never a step, with the `origin` of the write;
delivered inside the recording owner's identity.

###### Type Parameters

###### K

`K` *extends* [`PluginBrowserRecordingEventKind`](PluginBrowserRecordingEventKind.md)

###### Parameters

###### kind

`K`

###### handler

(`ev`) => `void` \| `Promise`\<`void`\>

###### Returns

() => `void`

##### Call Signature

> **on**\<`K`\>(`kind`, `handler`): () => `void`

API 13: `browser_annotation_created|updated|sent|resolved|dismissed|purged` also need
`browser:annotations:read`. Metadata only, never the comment nor the page, with the
`origin` of the write; delivered inside the annotation owner's identity.

###### Type Parameters

###### K

`K` *extends* [`PluginBrowserAnnotationEventKind`](PluginBrowserAnnotationEventKind.md)

###### Parameters

###### kind

`K`

###### handler

(`ev`) => `void` \| `Promise`\<`void`\>

###### Returns

() => `void`

##### Call Signature

> **on**\<`K`\>(`kind`, `handler`): () => `void`

API 22: `google.account.changed`, `google.retention.due` also need `google:use`;
only for the accounts granted to this plugin. They run as the plugin itself.

###### Type Parameters

###### K

`K` *extends* [`PluginGoogleEventKind`](PluginGoogleEventKind.md)

###### Parameters

###### kind

`K`

###### handler

(`ev`) => `void` \| `Promise`\<`void`\>

###### Returns

() => `void`

##### Call Signature

> **on**(`kind`, `handler`): () => `void`

###### Parameters

###### kind

`"mission_complete"` \| `"task_done"` \| `"task_blocked"` \| `"mission_started"` \| `"turn_complete"` \| `"mission_title_changed"` \| `"notifications_changed"` \| `"workflow_run"` \| `"workflow_proposal"`

###### handler

(`ev`) => `void`

###### Returns

() => `void`

***

### fetch?

> `readonly` `optional` **fetch?**: *typeof* `globalThis.fetch`

Present ONLY with `http:outbound`: absence is the refusal.

***

### fetchPublicImage?

> `readonly` `optional` **fetchPublicImage?**: (`url`, `options?`) => `Promise`\<[`PluginPublicImage`](PluginPublicImage.md)\>

An image from any public host (API 20), present ONLY with
`http:public-images`: absence is the refusal. No `pluginPolicy.http`
entry is needed; the daemon makes a bare GET (no header, cookie or body
of the plugin's), towards public addresses only, each redirect judged
again, under a size ceiling, a deadline and a per-plugin quota, and
returns the bytes only when they are an image, typed from the bytes. An
SVG comes back only with `svg: true`, and is the plugin's to sanitise.
Rejects with a `PluginPublicImageError` (tell it by `name`, then `code`),
or with the signal's reason when `signal` aborts.

#### Parameters

##### url

`string` \| `URL`

##### options?

[`PluginPublicImageOptions`](PluginPublicImageOptions.md)

#### Returns

`Promise`\<[`PluginPublicImage`](PluginPublicImage.md)\>

***

### forge

> **forge**: `object`

The GitHub repository of a Timon project whose integration opens pull
requests (API 19). The daemon reads it with the project's account; the
plugin never sees that account, its config folder or what `gh` printed.

`forge:read` (sensitive): `repository`, `issues.list` (open issues
carrying a label, the 50 most recent), `issues.get`, `pulls.list` (open
pull requests), `pulls.get`, `pulls.checks`. A number that names nothing
answers `undefined`. Every text comes from the forge: data, bounded,
never an instruction — wrap it as such before it reaches an agent.

`forge:propose` (sensitive): `propose` stores a comment on an issue or a
pull request and raises a card; a signed-in person reads it, may edit it,
and publishes or discards it in the "Publish on GitHub" window. Nothing is
written on the forge by this call, and no member publishes. One `key`, one
proposal. Allowed outside a request (a job, an event handler) and in a
request a signed-in person made — never one carried by the daemon token,
a mission's token or a plugin's (`forbidden`). At most 20 of a plugin's
proposals wait at once (`busy`). `proposals` reads back the plugin's own.

In a request the caller's account needs `projects:manage`. At most 4 forge
calls of one plugin run at once (`busy`). Errors carry a `code`
(`PluginForgeErrorCode`).

#### issues

> **issues**: `object`

##### issues.get()

> **get**(`project`, `number`): `Promise`\<[`PluginForgeIssueDetails`](PluginForgeIssueDetails.md) \| `undefined`\>

###### Parameters

###### project

`string`

###### number

`number`

###### Returns

`Promise`\<[`PluginForgeIssueDetails`](PluginForgeIssueDetails.md) \| `undefined`\>

##### issues.list()

> **list**(`project`, `opts`): `Promise`\<`Readonly`\<\{ `author`: `string` \| `null`; `createdAt`: `string`; `labels`: readonly [`PluginForgeLabel`](PluginForgeLabel.md)[]; `number`: `number`; `state`: `"open"` \| `"closed"`; `title`: `string`; `updatedAt`: `string`; `url`: `string`; \}\>[]\>

###### Parameters

###### project

`string`

###### opts

###### label

`string`

###### Returns

`Promise`\<`Readonly`\<\{ `author`: `string` \| `null`; `createdAt`: `string`; `labels`: readonly [`PluginForgeLabel`](PluginForgeLabel.md)[]; `number`: `number`; `state`: `"open"` \| `"closed"`; `title`: `string`; `updatedAt`: `string`; `url`: `string`; \}\>[]\>

#### proposals

> **proposals**: `object`

##### proposals.get()

> **get**(`project`, `id`): `Promise`\<`Readonly`\<\{ `body`: `string`; `createdAt`: `number`; `id`: `string`; `key`: `string`; `kind`: `"comment"`; `project`: `string`; `publishedAt`: `number` \| `null`; `repo`: `string`; `sourceRef`: `string` \| `null`; `state`: [`PluginForgeProposalState`](PluginForgeProposalState.md); `target`: `Readonly`\<\{ `number`: `number`; `type`: `"issue"` \| `"pull"`; `url`: `string`; \}\>; `updatedAt`: `number`; `url`: `string` \| `null`; \}\> \| `undefined`\>

###### Parameters

###### project

`string`

###### id

`string`

###### Returns

`Promise`\<`Readonly`\<\{ `body`: `string`; `createdAt`: `number`; `id`: `string`; `key`: `string`; `kind`: `"comment"`; `project`: `string`; `publishedAt`: `number` \| `null`; `repo`: `string`; `sourceRef`: `string` \| `null`; `state`: [`PluginForgeProposalState`](PluginForgeProposalState.md); `target`: `Readonly`\<\{ `number`: `number`; `type`: `"issue"` \| `"pull"`; `url`: `string`; \}\>; `updatedAt`: `number`; `url`: `string` \| `null`; \}\> \| `undefined`\>

##### proposals.list()

> **list**(`project`): `Promise`\<`Readonly`\<\{ `body`: `string`; `createdAt`: `number`; `id`: `string`; `key`: `string`; `kind`: `"comment"`; `project`: `string`; `publishedAt`: `number` \| `null`; `repo`: `string`; `sourceRef`: `string` \| `null`; `state`: [`PluginForgeProposalState`](PluginForgeProposalState.md); `target`: `Readonly`\<\{ `number`: `number`; `type`: `"issue"` \| `"pull"`; `url`: `string`; \}\>; `updatedAt`: `number`; `url`: `string` \| `null`; \}\>[]\>

###### Parameters

###### project

`string`

###### Returns

`Promise`\<`Readonly`\<\{ `body`: `string`; `createdAt`: `number`; `id`: `string`; `key`: `string`; `kind`: `"comment"`; `project`: `string`; `publishedAt`: `number` \| `null`; `repo`: `string`; `sourceRef`: `string` \| `null`; `state`: [`PluginForgeProposalState`](PluginForgeProposalState.md); `target`: `Readonly`\<\{ `number`: `number`; `type`: `"issue"` \| `"pull"`; `url`: `string`; \}\>; `updatedAt`: `number`; `url`: `string` \| `null`; \}\>[]\>

#### pulls

> **pulls**: `object`

##### pulls.checks()

> **checks**(`project`, `number`): `Promise`\<`Readonly`\<\{ `checks`: readonly [`PluginForgeCheck`](PluginForgeCheck.md)[]; `draft`: `boolean`; `mergeable`: `"mergeable"` \| `"conflicting"` \| `"unknown"`; `mergeState`: [`PluginForgeMergeState`](PluginForgeMergeState.md); `number`: `number`; `review`: `"approved"` \| `"changes_requested"` \| `"review_required"` \| `null`; `state`: `"open"` \| `"closed"` \| `"merged"`; \}\> \| `undefined`\>

###### Parameters

###### project

`string`

###### number

`number`

###### Returns

`Promise`\<`Readonly`\<\{ `checks`: readonly [`PluginForgeCheck`](PluginForgeCheck.md)[]; `draft`: `boolean`; `mergeable`: `"mergeable"` \| `"conflicting"` \| `"unknown"`; `mergeState`: [`PluginForgeMergeState`](PluginForgeMergeState.md); `number`: `number`; `review`: `"approved"` \| `"changes_requested"` \| `"review_required"` \| `null`; `state`: `"open"` \| `"closed"` \| `"merged"`; \}\> \| `undefined`\>

##### pulls.get()

> **get**(`project`, `number`): `Promise`\<[`PluginForgePullDetails`](PluginForgePullDetails.md) \| `undefined`\>

###### Parameters

###### project

`string`

###### number

`number`

###### Returns

`Promise`\<[`PluginForgePullDetails`](PluginForgePullDetails.md) \| `undefined`\>

##### pulls.list()

> **list**(`project`): `Promise`\<`Readonly`\<\{ `author`: `string` \| `null`; `closingIssues`: readonly [`PluginForgeIssueRef`](PluginForgeIssueRef.md)[]; `headOwner`: `string` \| `null`; `headRepository`: `string` \| `null`; `isDraft`: `boolean`; `labels`: readonly [`PluginForgeLabel`](PluginForgeLabel.md)[]; `maintainerCanModify`: `boolean`; `mergeState`: [`PluginForgeMergeState`](PluginForgeMergeState.md); `number`: `number`; `title`: `string`; `updatedAt`: `string`; `url`: `string`; \}\>[]\>

###### Parameters

###### project

`string`

###### Returns

`Promise`\<`Readonly`\<\{ `author`: `string` \| `null`; `closingIssues`: readonly [`PluginForgeIssueRef`](PluginForgeIssueRef.md)[]; `headOwner`: `string` \| `null`; `headRepository`: `string` \| `null`; `isDraft`: `boolean`; `labels`: readonly [`PluginForgeLabel`](PluginForgeLabel.md)[]; `maintainerCanModify`: `boolean`; `mergeState`: [`PluginForgeMergeState`](PluginForgeMergeState.md); `number`: `number`; `title`: `string`; `updatedAt`: `string`; `url`: `string`; \}\>[]\>

#### propose()

> **propose**(`project`, `input`): `Promise`\<`Readonly`\<\{ `created`: `boolean`; `proposal`: [`PluginForgeProposal`](PluginForgeProposal.md); \}\>\>

##### Parameters

###### project

`string`

###### input

[`PluginForgeProposalInput`](PluginForgeProposalInput.md)

##### Returns

`Promise`\<`Readonly`\<\{ `created`: `boolean`; `proposal`: [`PluginForgeProposal`](PluginForgeProposal.md); \}\>\>

#### repository()

> **repository**(`project`): `Promise`\<`Readonly`\<\{ `project`: `string`; `repo`: `string`; `url`: `string`; \}\> \| `undefined`\>

##### Parameters

###### project

`string`

##### Returns

`Promise`\<`Readonly`\<\{ `project`: `string`; `repo`: `string`; `url`: `string`; \}\> \| `undefined`\>

***

### google

> **google**: [`PluginGoogle`](PluginGoogle.md)

Gmail, Calendar and Drive of the Google accounts connected to Timon
(API 22), `google:use` (sensitive) and the manifest's `google.scopes`.
Every call goes through Google's remote MCP servers with the account's
token, which stays in the daemon: there is no member that hands it out.

A plugin sees only the accounts the person granted to it. The grant comes
with a consent: `requestScopes` (or the `consentUrl` of a `scope_missing`
error) returns Google's consent page, and once the person agrees, the
account is granted to this plugin for the scopes asked. A plugin may ask
for all its scopes at once. The person withdraws a grant in Timon's Google
connector page.

`callTool` picks Google's endpoint per call: `v1self` (default) or `v1`,
whose sensitive tools (sending a mail…) ask the person to confirm during
the call. `v1` needs a person: a call in a request a signed-in person made,
or for an attended mission; a job or an unattended mission gets
`elicitation_unavailable`. A confirmation goes
to `onElicitation`, which shows it; only the person's session accepts it
(`answerElicitation`), and with nobody to ask it is declined at once.

Every result is marked `{ source: 'google', account, expires_at }`: what
the plugin derives from it is dropped by `expires_at` (30 days at most),
on `google.retention.due`, and at once on `google.account.changed` with
`change: 'removed'`. In a request, only the accounts the caller connected.
Errors carry a `code` (`PluginGoogleErrorCode`) and `details`.

***

### host

> **host**: `object`

#### exec()

> **exec**(`bin`, `args?`, `opts?`): `Promise`\<[`PluginExecResult`](PluginExecResult.md)\>

##### Parameters

###### bin

`string`

###### args?

readonly `string`[]

###### opts?

###### cwd?

`string`

##### Returns

`Promise`\<[`PluginExecResult`](PluginExecResult.md)\>

***

### id

> `readonly` **id**: `string`

***

### kanban

> **kanban**: `object`

The board's tasks, `kanban:read` / `kanban:write` (`kanban:delete` for
`delete`, `kanban:read:project` for a job's granted projects). Bounded by the caller like `missions.list`: in a
request, what that user sees and writes; in a job, the tasks this plugin
created, plus — read only — the projects the operator granted it in
`pluginPolicy.kanban.projects`. A task outside that view answers as one that
does not exist. Errors of the input carry a `code` (`PluginTaskErrorCode`).

A task with `mirror: true` is the inert image of a ticket in another system:
never dispatched, its closure starts nothing. Every write carries
`origin: { kind: 'plugin', id }` on the events it causes
(`task_created`, `task_updated`, `task_assigned`, `task_deleted`,
`task_unblocked` via `ctx.events.on`), so a sync drops its own echo.

#### refs

> **refs**: `object`

Where a task lives outside Timon; one `(provider, ref)` points at one task.

##### refs.findByRef()

> **findByRef**(`provider`, `ref`): `Promise`\<[`PluginTask`](PluginTask.md) \| `undefined`\>

The task a ticket points at, `undefined` when none or not visible.

###### Parameters

###### provider

`string`

###### ref

`string`

###### Returns

`Promise`\<[`PluginTask`](PluginTask.md) \| `undefined`\>

##### refs.list()

> **list**(`taskId`): `Promise`\<[`PluginTaskLink`](PluginTaskLink.md)[]\>

###### Parameters

###### taskId

`string`

###### Returns

`Promise`\<[`PluginTaskLink`](PluginTaskLink.md)[]\>

##### refs.remove()

> **remove**(`taskId`, `provider`, `ref`): `Promise`\<`boolean`\>

###### Parameters

###### taskId

`string`

###### provider

`string`

###### ref

`string`

###### Returns

`Promise`\<`boolean`\>

##### refs.set()

> **set**(`taskId`, `link`): `Promise`\<[`PluginTaskLink`](PluginTaskLink.md)\>

Ties the task to a ticket, or refreshes url/label of that tie.

###### Parameters

###### taskId

`string`

###### link

[`PluginTaskLinkInput`](PluginTaskLinkInput.md)

###### Returns

`Promise`\<[`PluginTaskLink`](PluginTaskLink.md)\>

#### todos

> **todos**: [`PluginTodos`](PluginTodos.md)

The TO DO notebook, `todos:read` / `todos:write` — separate from the
task permissions, because a task spawns an agent and an idea does not.
Bounded by the caller like `missions.list`: in a request, what that user
sees; in a job, the ideas this plugin created. An idea outside that view
answers as one that does not exist. Errors carry a `code`
(`PluginTodoErrorCode`).

#### add()

> **add**(`task`): `Promise`\<[`PluginTask`](PluginTask.md)\>

##### Parameters

###### task

[`PluginTaskInput`](PluginTaskInput.md)

##### Returns

`Promise`\<[`PluginTask`](PluginTask.md)\>

#### block()

> **block**(`id`, `reason`): `Promise`\<[`PluginTask`](PluginTask.md)\>

Closes the task as blocked. `reason` is required.

##### Parameters

###### id

`string`

###### reason

`string`

##### Returns

`Promise`\<[`PluginTask`](PluginTask.md)\>

#### delete()

> **delete**(`id`, `opts?`): `Promise`\<\{ `deleted`: `string`[]; \}\>

`kanban:delete`. Refused (`conflict`, `reason: 'task_state'` | `'task_dependents'` | …)
 while the task runs, has dependents, a worktree or a pipeline step.
 `chain` deletes the verification chain it heads; returns every id deleted.

##### Parameters

###### id

`string`

###### opts?

###### chain?

`boolean`

##### Returns

`Promise`\<\{ `deleted`: `string`[]; \}\>

#### done()

> **done**(`id`, `input`): `Promise`\<[`PluginTask`](PluginTask.md)\>

Closes the task as done. `comment` is required.

##### Parameters

###### id

`string`

###### input

[`PluginTaskDoneInput`](PluginTaskDoneInput.md)

##### Returns

`Promise`\<[`PluginTask`](PluginTask.md)\>

#### ensure()

> **ensure**(`task`, `links`): `Promise`\<\{ `created`: `boolean`; `task`: [`PluginTask`](PluginTask.md); \}\>

Creates the task unless one of `links` is already tied to a task the
 caller sees: that one is returned with `created: false`. Tied to a task
 it cannot see, `conflict`. The task and its links land in one transaction.

##### Parameters

###### task

[`PluginTaskInput`](PluginTaskInput.md)

###### links

readonly [`PluginTaskLinkInput`](PluginTaskLinkInput.md)[]

##### Returns

`Promise`\<\{ `created`: `boolean`; `task`: [`PluginTask`](PluginTask.md); \}\>

#### get()

> **get**(`id`): `Promise`\<[`PluginTask`](PluginTask.md) \| `undefined`\>

One task; `undefined` when unknown or outside the caller's view.

##### Parameters

###### id

`string`

##### Returns

`Promise`\<[`PluginTask`](PluginTask.md) \| `undefined`\>

#### list()

> **list**(`filter?`): `Promise`\<[`PluginTask`](PluginTask.md)[]\>

##### Parameters

###### filter?

[`PluginTaskFilter`](PluginTaskFilter.md)

##### Returns

`Promise`\<[`PluginTask`](PluginTask.md)[]\>

#### update()

> **update**(`id`, `patch`): `Promise`\<[`PluginTask`](PluginTask.md)\>

##### Parameters

###### id

`string`

###### patch

[`PluginTaskPatch`](PluginTaskPatch.md)

##### Returns

`Promise`\<[`PluginTask`](PluginTask.md)\>

***

### layout

> **layout**: `Omit`\<`ScopedLayout`, `"navigate"` \| `"onboardingProfile"`\>

The screen of an account (API 10): read it with `layout:read`, ask its
owner to change it with `layout:propose`, save a preset with
`layout:presets`. Same guards and same cards as the `widgets_*`,
`islands_*` and `nav_*` MCP tools: nothing is applied without the owner's
click on a card in a mission's conversation. The account is the one of
the REQUEST — a job has none and every call throws `no_owner` — and a
proposal names one of that account's own missions. The card shows
`plugin:<id>` as its author and the answer never goes to the mission's
agent: read it back with `proposals.get` / `proposals.list` (this plugin's
cards only). Errors carry a `code` (`PluginLayoutErrorCode`).

***

### license

> **license**: `object`

`license:read`. The edition and nothing else: licences are managed elsewhere.

#### edition()

> **edition**(): `Promise`\<[`PluginEdition`](PluginEdition.md)\>

##### Returns

`Promise`\<[`PluginEdition`](PluginEdition.md)\>

***

### log

> `readonly` **log**: [`PluginLog`](PluginLog.md)

***

### mcp

> **mcp**: `object`

Timon's MCP tools for an agent that runs elsewhere, `mcp:issue` (API 7).
A token is bound to ONE running mission and its agent, limited to the
listed tools, short-lived, revoked when the mission ends, and refused by
the REST API. The mission must be visible to the caller, or run on a
backend this plugin registered.

#### issueToken()

> **issueToken**(`input`): `Promise`\<[`PluginMcpToken`](PluginMcpToken.md)\>

##### Parameters

###### input

[`PluginMcpTokenInput`](PluginMcpTokenInput.md)

##### Returns

`Promise`\<[`PluginMcpToken`](PluginMcpToken.md)\>

#### revokeToken()

> **revokeToken**(`tokenId`): `Promise`\<`boolean`\>

`true` when a token this plugin issued was live and is now revoked.

##### Parameters

###### tokenId

`string`

##### Returns

`Promise`\<`boolean`\>

***

### mcpServers

> **mcpServers**: [`PluginMcpServers`](PluginMcpServers.md)

MCP server declarations (API 10), `mcp-servers:read` / `mcp-servers:write`
— sensitive. `http` only unless a superadmin is the caller, or `plugin`
(API 22) for a route of this plugin's own, which agents reach with their
mission's identity; only the servers this plugin declared; secrets always
read back masked. Errors carry a `code` (`PluginMcpServerErrorCode`).

***

### memory

> **memory**: `object`

Timon's memory (API 10), `memory:read` (search, overview, list, show) /
`memory:write` (add, rm). In a request the caller needs the matching right
on his account — `agents:read` or `agents:manage` to read, `agents:manage`
to write; an anonymous request is refused. A job acts as `plugin:<id>` and
sees only what this plugin wrote: its rules, and the memory files of the
agents it created. A rule written here carries `source: 'plugin:<id>'`;
`rules.rm` removes only such rules, unless the caller is a superadmin.
`scope: 'global'` and `tier: 'core'` need a superadmin caller. Errors carry
a `code` (`PluginMemoryErrorCode`).

#### rules

> **rules**: `object`

##### rules.add()

> **add**(`input`): `Promise`\<`Readonly`\<\{ `agent`: `string` \| `null`; `createdAt`: `number`; `id`: `number`; `kind`: `string`; `mine`: `boolean`; `project`: `string` \| `null`; `role`: `string` \| `null`; `scope`: `string`; `source`: `string`; `status`: `string`; `text`: `string`; `tier`: `string`; \}\>\>

###### Parameters

###### input

[`PluginMemoryRuleInput`](PluginMemoryRuleInput.md)

###### Returns

`Promise`\<`Readonly`\<\{ `agent`: `string` \| `null`; `createdAt`: `number`; `id`: `number`; `kind`: `string`; `mine`: `boolean`; `project`: `string` \| `null`; `role`: `string` \| `null`; `scope`: `string`; `source`: `string`; `status`: `string`; `text`: `string`; `tier`: `string`; \}\>\>

##### rules.list()

> **list**(`filter?`): `Promise`\<`Readonly`\<\{ `agent`: `string` \| `null`; `createdAt`: `number`; `id`: `number`; `kind`: `string`; `mine`: `boolean`; `project`: `string` \| `null`; `role`: `string` \| `null`; `scope`: `string`; `source`: `string`; `status`: `string`; `text`: `string`; `tier`: `string`; \}\>[]\>

###### Parameters

###### filter?

[`PluginMemoryRuleFilter`](PluginMemoryRuleFilter.md)

###### Returns

`Promise`\<`Readonly`\<\{ `agent`: `string` \| `null`; `createdAt`: `number`; `id`: `number`; `kind`: `string`; `mine`: `boolean`; `project`: `string` \| `null`; `role`: `string` \| `null`; `scope`: `string`; `source`: `string`; `status`: `string`; `text`: `string`; `tier`: `string`; \}\>[]\>

##### rules.rm()

> **rm**(`id`): `Promise`\<`Readonly`\<\{ `agent`: `string` \| `null`; `createdAt`: `number`; `id`: `number`; `kind`: `string`; `mine`: `boolean`; `project`: `string` \| `null`; `role`: `string` \| `null`; `scope`: `string`; `source`: `string`; `status`: `string`; `text`: `string`; `tier`: `string`; \}\>\>

###### Parameters

###### id

`number`

###### Returns

`Promise`\<`Readonly`\<\{ `agent`: `string` \| `null`; `createdAt`: `number`; `id`: `number`; `kind`: `string`; `mine`: `boolean`; `project`: `string` \| `null`; `role`: `string` \| `null`; `scope`: `string`; `source`: `string`; `status`: `string`; `text`: `string`; `tier`: `string`; \}\>\>

#### overview()

> **overview**(): `Promise`\<`MemoryOverview`\>

##### Returns

`Promise`\<`MemoryOverview`\>

#### search()

> **search**(`query`): `Promise`\<`MemorySearchResult`\>

##### Parameters

###### query

`string`

##### Returns

`Promise`\<`MemorySearchResult`\>

#### show()

##### Call Signature

> **show**(`scope`, `id`): `Promise`\<`Readonly`\<\{ `modified`: `number`; `name`: `string`; `size`: `number`; \}\>[]\>

The memory files of an agent or a project; with `file`, its content.

###### Parameters

###### scope

[`PluginMemoryTargetScope`](PluginMemoryTargetScope.md)

###### id

`string`

###### Returns

`Promise`\<`Readonly`\<\{ `modified`: `number`; `name`: `string`; `size`: `number`; \}\>[]\>

##### Call Signature

> **show**(`scope`, `id`, `file`): `Promise`\<`Readonly`\<\{ `content`: `string`; `name`: `string`; \}\>\>

###### Parameters

###### scope

[`PluginMemoryTargetScope`](PluginMemoryTargetScope.md)

###### id

`string`

###### file

`string`

###### Returns

`Promise`\<`Readonly`\<\{ `content`: `string`; `name`: `string`; \}\>\>

***

### messages

> **messages**: [`PluginMessages`](PluginMessages.md)

The inbox of the agents this plugin created (API 10), `messages:send` /
`messages:read` — sensitive: other agents' words. In a request the
account's own rules apply (`agents:communicate`); a job reaches only its
agents. Errors carry a `code` (`PluginMessageErrorCode`).

***

### missions

> **missions**: `object`

Missions. `spawn` / `get` / `list` since API 1 (`missions:spawn` /
`missions:read`). API 10 adds control of an existing mission,
`missions:control`: `send`, `kill`, `fork`, `stopScope`; and reading what
was said, `missions:transcript`: `search`, `summarize`. Everything is
bounded by the caller like `list`: in a request, the missions of that
account (and the right on that account); in a job, the missions owned by
`plugin:<id>`. A mission outside that view answers `not_found`. `send`,
`fork` and `summarize` consume the machine's AI subscription and so go
through `pluginPolicy.spawn` (approval, quota) like `spawn`. Errors carry a
`code` (`PluginMissionErrorCode`).

`spawn` also takes `model`, `backend`, `extraSkills`, `extraMcp`, `allow`
(API 10): without `agents:privileged-config` on the calling account (a job
never has it) they may only restate what the agent already declares.

#### fork()

> **fork**(`missionId`, `input`): `Promise`\<[`PluginMissionFork`](PluginMissionFork.md)\>

Continuation on another agent, seeded with the summary. The summary comes back with `missions:transcript` only.

##### Parameters

###### missionId

`string`

###### input

[`PluginMissionForkInput`](PluginMissionForkInput.md)

##### Returns

`Promise`\<[`PluginMissionFork`](PluginMissionFork.md)\>

#### get()

> **get**(`id`): `Promise`\<`unknown`\>

##### Parameters

###### id

`string`

##### Returns

`Promise`\<`unknown`\>

#### kill()

> **kill**(`missionId`): `Promise`\<\{ `outcome`: `"killed"` \| `"closed"`; \}\>

Terminates a running mission.

##### Parameters

###### missionId

`string`

##### Returns

`Promise`\<\{ `outcome`: `"killed"` \| `"closed"`; \}\>

#### list()

> **list**(`opts?`): `Promise`\<`unknown`[]\>

##### Parameters

###### opts?

###### agents?

`string`[]

###### limit?

`number`

###### status?

`string`

##### Returns

`Promise`\<`unknown`[]\>

#### rename()

> **rename**(`missionId`, `title`): `Promise`\<\{ `title`: `string` \| `null`; \}\>

Renames a mission by hand (`manual`, which no automatic title overwrites); `null` clears it. `missions:control`.

##### Parameters

###### missionId

`string`

###### title

`string` \| `null`

##### Returns

`Promise`\<\{ `title`: `string` \| `null`; \}\>

#### search()

> **search**(`q`, `filter?`): `Promise`\<[`PluginMissionSearchResult`](PluginMissionSearchResult.md)\>

Full-text search over the caller's mission history, `missions:transcript`.

##### Parameters

###### q

`string`

###### filter?

[`PluginMissionSearchFilter`](PluginMissionSearchFilter.md)

##### Returns

`Promise`\<[`PluginMissionSearchResult`](PluginMissionSearchResult.md)\>

#### send()

> **send**(`missionId`, `text`): `Promise`\<[`PluginMissionSendResult`](PluginMissionSendResult.md)\>

Follow-up turn on a mission, as `plugin:<id>` (the chat shows who spoke). A dead process is resumed in place.

##### Parameters

###### missionId

`string`

###### text

`string`

##### Returns

`Promise`\<[`PluginMissionSendResult`](PluginMissionSendResult.md)\>

#### spawn()

> **spawn**(`input`): `Promise`\<`string`\>

##### Parameters

###### input

[`PluginMissionInput`](PluginMissionInput.md)

##### Returns

`Promise`\<`string`\>

#### stopScope()

> **stopScope**(`scope`): `Promise`\<`Readonly`\<`Record`\<`string`, `unknown`\>\>\>

Technical stop of ONE agent or ONE project: kills its running missions, settles its requests, blocks its open tasks, switches off its triggers. A non-superadmin stops its own rows only.

##### Parameters

###### scope

[`PluginStopScope`](PluginStopScope.md)

##### Returns

`Promise`\<`Readonly`\<`Record`\<`string`, `unknown`\>\>\>

#### summarize()

> **summarize**(`missionId`, `opts?`): `Promise`\<[`PluginMissionSummary`](PluginMissionSummary.md)\>

Compressed transcript, `missions:transcript`.

##### Parameters

###### missionId

`string`

###### opts?

###### force?

`boolean`

##### Returns

`Promise`\<[`PluginMissionSummary`](PluginMissionSummary.md)\>

***

### modules

> **modules**: `object`

`plugins:read`. The bundled modules and what the kernel does with each.

#### list()

> **list**(): `Promise`\<[`PluginModuleInfo`](PluginModuleInfo.md)[]\>

##### Returns

`Promise`\<[`PluginModuleInfo`](PluginModuleInfo.md)[]\>

***

### notifications

> **notifications**: [`PluginNotifications`](PluginNotifications.md)

The notification centre, `notifications:read` / `notifications:write`
(API 10). In a request, the caller's notifications (`notifications:read:all`
widens it for an account that holds it); in a job, the ones owned by
`plugin:<id>`. One outside that view answers as one that does not exist.
Raising a notification stays `ctx.notify`. Errors carry a `code`
(`PluginNotificationErrorCode`).

***

### notify

> **notify**: `object`

#### alert()

> **alert**(`title`, `body?`, `opts?`): `void`

##### Parameters

###### title

`string`

###### body?

`string`

###### opts?

###### urgent?

`boolean`

##### Returns

`void`

#### report()

> **report**(`title`, `body?`): `void`

##### Parameters

###### title

`string`

###### body?

`string`

##### Returns

`void`

***

### onboarding

> **onboarding**: `object`

The profile the account picked in the onboarding, `onboarding:read` (API 10).

#### profile

> **profile**: `ScopedLayout`\[`"onboardingProfile"`\]

***

### outbox

> **outbox**: [`PluginOutbox`](PluginOutbox.md)

Durable, ordered, optionally signed outgoing calls.

***

### permissions

> `readonly` **permissions**: [`PluginPermissions`](PluginPermissions.md)

Permissions declared and validated by the manifest, with `request` from API 26.

***

### permissionSource

> **permissionSource**: [`PluginPermissionSource`](PluginPermissionSource.md)

API 15 — answers which rights an account holds. Requires the sensitive `accounts:permissions-source`; signed plugins only.

***

### pipelines

> **pipelines**: `object`

Multi-agent templates, `pipelines:read` / `pipelines:write` / `pipelines:run`
(API 10): steps wired by `deps_on`; a run opens one Kanban task per step.
A pipeline belongs to this plugin (owner `plugin:<id>`): `delete` reaches
only its own, and of another's `get` shows a summary without prompts. A
step cannot carry skills, MCP servers, tools or a model/permission
override. `run` also needs `kanban:write` (the manifest, and the caller's
account in a request); its tasks belong to the caller, or to `plugin:<id>`
in a job, and `runStatus` reads only those runs. A run with nobody in front
(a job, an event handler, a webhook delivery) takes the operator's
`pluginPolicy.spawn` approval and one unit of quota per step, all or nothing:
refused, `code: 'forbidden'` and no step opens. Errors carry a `code`
(`PluginAutomationErrorCode`).

#### create()

> **create**(`input`): `Promise`\<[`PluginOwnPipeline`](PluginOwnPipeline.md)\>

##### Parameters

###### input

[`PluginPipelineInput`](PluginPipelineInput.md)

##### Returns

`Promise`\<[`PluginOwnPipeline`](PluginOwnPipeline.md)\>

#### delete()

> **delete**(`pipelineId`): `Promise`\<`boolean`\>

`false` for a pipeline the plugin cannot see.

##### Parameters

###### pipelineId

`string`

##### Returns

`Promise`\<`boolean`\>

#### get()

> **get**(`pipelineId`): `Promise`\<[`PluginPipeline`](PluginPipeline.md) \| [`PluginOwnPipeline`](PluginOwnPipeline.md) \| `undefined`\>

##### Parameters

###### pipelineId

`string`

##### Returns

`Promise`\<[`PluginPipeline`](PluginPipeline.md) \| [`PluginOwnPipeline`](PluginOwnPipeline.md) \| `undefined`\>

#### list()

> **list**(): `Promise`\<([`PluginPipeline`](PluginPipeline.md) \| [`PluginOwnPipeline`](PluginOwnPipeline.md))[]\>

##### Returns

`Promise`\<([`PluginPipeline`](PluginPipeline.md) \| [`PluginOwnPipeline`](PluginOwnPipeline.md))[]\>

#### run()

> **run**(`pipelineId`, `input?`): `Promise`\<[`PluginPipelineRun`](PluginPipelineRun.md)\>

##### Parameters

###### pipelineId

`string`

###### input?

`Record`\<`string`, `unknown`\>

##### Returns

`Promise`\<[`PluginPipelineRun`](PluginPipelineRun.md)\>

#### runStatus()

> **runStatus**(`runId`): `Promise`\<[`PluginPipelineRunStatus`](PluginPipelineRunStatus.md) \| `undefined`\>

`undefined` for a run the caller could not have started.

##### Parameters

###### runId

`string`

##### Returns

`Promise`\<[`PluginPipelineRunStatus`](PluginPipelineRunStatus.md) \| `undefined`\>

***

### plugins

> **plugins**: `object`

`plugins:read` lists what is installed (a request sees what its account
may see, a job everything); `plugins:manage` switches. A bundled module
needs the `plugins:manage` right on the account, a third-party plugin a
superadmin; never a job, never the plugin itself. Install and removal stay
with the operator.

#### list()

> **list**(): `Promise`\<[`PluginInfo`](PluginInfo.md)[]\>

##### Returns

`Promise`\<[`PluginInfo`](PluginInfo.md)[]\>

#### setEnabled()

> **setEnabled**(`pluginId`, `enabled`): `Promise`\<`boolean`\>

##### Parameters

###### pluginId

`string`

###### enabled

`boolean`

##### Returns

`Promise`\<`boolean`\>

***

### projects

> **projects**: `object`

Projects and their workspaces, `projects:read` (list, get, workspaces, roles) /
`projects:manage` (create, update, setRole; sensitive) — API 10. Reading is
open to every authenticated caller, as the project list is; the working
directory is shown only with `projects:manage`. A plugin edits (metadata,
role pins) only the projects it registered, unless the caller is a
superadmin; a path the daemon cannot use is refused for anyone else. A
workspace named in a write must exist unless `createWorkspace` is passed.
Errors carry a `code` (`PluginProjectErrorCode`). Writes emit
`project_created` / `project_updated`.

#### create()

> **create**(`input`): `Promise`\<`Readonly`\<\{ `project`: [`PluginProject`](PluginProject.md); `warnings`: readonly [`PluginProjectWarning`](PluginProjectWarning.md)[]; \}\>\>

##### Parameters

###### input

[`PluginProjectInput`](PluginProjectInput.md)

##### Returns

`Promise`\<`Readonly`\<\{ `project`: [`PluginProject`](PluginProject.md); `warnings`: readonly [`PluginProjectWarning`](PluginProjectWarning.md)[]; \}\>\>

#### get()

> **get**(`slug`): `Promise`\<`Readonly`\<\{ `color`: `string` \| `null`; `createdBy`: `string` \| `null`; `cwd`: `string` \| `null`; `icon`: `string` \| `null`; `kind`: `string` \| `null`; `lastActivity`: `number` \| `null`; `mine`: `boolean`; `name`: `string` \| `null`; `slug`: `string`; `speech`: `string` \| `null`; `status`: `string`; `workspace`: `string` \| `null`; \}\> \| `undefined`\>

##### Parameters

###### slug

`string`

##### Returns

`Promise`\<`Readonly`\<\{ `color`: `string` \| `null`; `createdBy`: `string` \| `null`; `cwd`: `string` \| `null`; `icon`: `string` \| `null`; `kind`: `string` \| `null`; `lastActivity`: `number` \| `null`; `mine`: `boolean`; `name`: `string` \| `null`; `slug`: `string`; `speech`: `string` \| `null`; `status`: `string`; `workspace`: `string` \| `null`; \}\> \| `undefined`\>

#### list()

> **list**(): `Promise`\<`Readonly`\<\{ `color`: `string` \| `null`; `createdBy`: `string` \| `null`; `cwd`: `string` \| `null`; `icon`: `string` \| `null`; `kind`: `string` \| `null`; `lastActivity`: `number` \| `null`; `mine`: `boolean`; `name`: `string` \| `null`; `slug`: `string`; `speech`: `string` \| `null`; `status`: `string`; `workspace`: `string` \| `null`; \}\>[]\>

##### Returns

`Promise`\<`Readonly`\<\{ `color`: `string` \| `null`; `createdBy`: `string` \| `null`; `cwd`: `string` \| `null`; `icon`: `string` \| `null`; `kind`: `string` \| `null`; `lastActivity`: `number` \| `null`; `mine`: `boolean`; `name`: `string` \| `null`; `slug`: `string`; `speech`: `string` \| `null`; `status`: `string`; `workspace`: `string` \| `null`; \}\>[]\>

#### roles()

> **roles**(`slug`): `Promise`\<`Readonly`\<`Partial`\<`Record`\<`TaskRole`, `Readonly`\<\{ `agent`: `string`; `backend?`: `string` \| `null`; `model?`: `string` \| `null`; `permissionMode?`: `string` \| `null`; \}\>\>\>\>\>

Which agent holds each task role on a project.

##### Parameters

###### slug

`string`

##### Returns

`Promise`\<`Readonly`\<`Partial`\<`Record`\<`TaskRole`, `Readonly`\<\{ `agent`: `string`; `backend?`: `string` \| `null`; `model?`: `string` \| `null`; `permissionMode?`: `string` \| `null`; \}\>\>\>\>\>

#### setRole()

> **setRole**(`slug`, `role`, `spec`): `Promise`\<`Readonly`\<`Partial`\<`Record`\<`TaskRole`, `Readonly`\<\{ `agent`: `string`; `backend?`: `string` \| `null`; `model?`: `string` \| `null`; `permissionMode?`: `string` \| `null`; \}\>\>\>\>\>

Pins the agent (and optional backend / model / permission mode) of a role; `null` clears the pin.

##### Parameters

###### slug

`string`

###### role

`string`

###### spec

[`PluginRoleInput`](PluginRoleInput.md) \| `null`

##### Returns

`Promise`\<`Readonly`\<`Partial`\<`Record`\<`TaskRole`, `Readonly`\<\{ `agent`: `string`; `backend?`: `string` \| `null`; `model?`: `string` \| `null`; `permissionMode?`: `string` \| `null`; \}\>\>\>\>\>

#### update()

> **update**(`slug`, `patch`): `Promise`\<`Readonly`\<\{ `project`: [`PluginProject`](PluginProject.md); `warnings`: readonly [`PluginProjectWarning`](PluginProjectWarning.md)[]; \}\>\>

##### Parameters

###### slug

`string`

###### patch

[`PluginProjectPatch`](PluginProjectPatch.md)

##### Returns

`Promise`\<`Readonly`\<\{ `project`: [`PluginProject`](PluginProject.md); `warnings`: readonly [`PluginProjectWarning`](PluginProjectWarning.md)[]; \}\>\>

#### workspaces()

> **workspaces**(): `Promise`\<`Readonly`\<\{ `color`: `string` \| `null`; `leadAgent`: `string` \| `null`; `name`: `string`; `projects`: readonly `string`[]; `slug`: `string`; \}\>[]\>

##### Returns

`Promise`\<`Readonly`\<\{ `color`: `string` \| `null`; `leadAgent`: `string` \| `null`; `name`: `string`; `projects`: readonly `string`[]; `slug`: `string`; \}\>[]\>

***

### provider

> **provider**: `ProviderServices`

What the daemon provides to a provider plugin so that it does not rebuild
it (API 12, `backends:register`): the runtime a provider is written with
(`ctx.provider.runtime`), and the services that need a privilege only the
daemon holds. A member throws for a plugin that declared an older
`apiVersion`. See the provider guide at https://docs.timon-ai.com/plugins/providers.

***

### questions

> **questions**: [`PluginQuestions`](PluginQuestions.md)

The questions agents ask the human (`question`, `kanban_plan`) that wait for
an answer, across every project, `questions:read` / `questions:answer`
(API 10). Bounded by the missions the caller can read, like the
conversation: a card outside that view answers as one that does not exist.
`answer` is sensitive: it unblocks the agent on the user's behalf, and
answering a Kanban plan has the agent apply it. Tool-use approvals are not
questions and are not listed. Errors carry a `code` (`PluginQuestionErrorCode`);
the events are `question_pending` / `question_resolved` (`events:subscribe`
+ `questions:read`).

***

### realtime

> **realtime**: [`PluginRealtime`](PluginRealtime.md)

***

### routines

> **routines**: `object`

Recurring work, `routines:read` / `routines:write` (API 10): a cron
expression, an agent, a prompt — one Kanban task per tick. The routine
belongs to this plugin (owner `plugin:<id>`) and so do its tasks; `update`
and `delete` reach only the routines this plugin created. `create` and
`update` also need `kanban:write` (the manifest, and the caller's account
in a request), never run more often than every five minutes, and fail with
a `PluginAutomationError` carrying a `code`. A routine ticks with nobody in
front: creating or enabling one is `forbidden` until the plugin is approved
to spawn (signed and declaring `missions:spawn`, or listed in
`pluginPolicy.spawn.approved`), and each tick takes the spawn quota shared
with `missions.spawn` (over it, the tick is skipped).

#### create()

> **create**(`input`): `Promise`\<[`PluginRoutine`](PluginRoutine.md)\>

##### Parameters

###### input

[`PluginRoutineInput`](PluginRoutineInput.md)

##### Returns

`Promise`\<[`PluginRoutine`](PluginRoutine.md)\>

#### delete()

> **delete**(`routineId`): `Promise`\<`boolean`\>

`false` for a routine the plugin cannot see.

##### Parameters

###### routineId

`string`

##### Returns

`Promise`\<`boolean`\>

#### list()

> **list**(): `Promise`\<[`PluginRoutine`](PluginRoutine.md)[]\>

##### Returns

`Promise`\<[`PluginRoutine`](PluginRoutine.md)[]\>

#### update()

> **update**(`routineId`, `patch`): `Promise`\<[`PluginRoutine`](PluginRoutine.md)\>

##### Parameters

###### routineId

`string`

###### patch

[`PluginRoutinePatch`](PluginRoutinePatch.md)

##### Returns

`Promise`\<[`PluginRoutine`](PluginRoutine.md)\>

***

### secrets

> **secrets**: [`PluginSecrets`](PluginSecrets.md)

Vault entries granted to this plugin. Requires `secrets:read`.

***

### series

> **series**: `object`

The fallback plan and the per-role LLM choices of a task series,
`series:read` / `series:manage` (sensitive) — API 10. A series is named by
its id or its pilot mission's; `current` does not exist for a plugin. It is
bounded like `ctx.kanban`: a request sees the series of the tasks and
missions its account sees, a job those of `plugin:<id>`; any other answers
`not_found`. A fallback rule is applied at once to the pending tasks unless
`apply: false`. Errors carry a `code` (`PluginSeriesErrorCode`).

#### fallback

> **fallback**: `object`

##### fallback.clear()

> **clear**(`seriesId`, `scope`, `group?`): `Promise`\<`Readonly`\<\{ `backend`: `string` \| `null`; `model`: `string` \| `null`; `planGroup`: `string` \| `null`; `scope`: `string`; `updatedAt`: `number`; \}\>[]\>

`group`: the rule of that plan group; absent = the series-wide one.

###### Parameters

###### seriesId

`string`

###### scope

`string`

###### group?

`string` \| `null`

###### Returns

`Promise`\<`Readonly`\<\{ `backend`: `string` \| `null`; `model`: `string` \| `null`; `planGroup`: `string` \| `null`; `scope`: `string`; `updatedAt`: `number`; \}\>[]\>

##### fallback.list()

> **list**(`seriesId`): `Promise`\<`Readonly`\<\{ `backend`: `string` \| `null`; `model`: `string` \| `null`; `planGroup`: `string` \| `null`; `scope`: `string`; `updatedAt`: `number`; \}\>[]\>

###### Parameters

###### seriesId

`string`

###### Returns

`Promise`\<`Readonly`\<\{ `backend`: `string` \| `null`; `model`: `string` \| `null`; `planGroup`: `string` \| `null`; `scope`: `string`; `updatedAt`: `number`; \}\>[]\>

##### fallback.set()

> **set**(`seriesId`, `rule`): `Promise`\<`Readonly`\<\{ `applied`: \{ `backend`: `string`; `model`: `string` \| `null`; \} \| `null`; `applyError`: `string` \| `null`; `rules`: readonly [`PluginSeriesRule`](PluginSeriesRule.md)[]; \}\>\>

###### Parameters

###### seriesId

`string`

###### rule

[`PluginSeriesFallbackInput`](PluginSeriesFallbackInput.md)

###### Returns

`Promise`\<`Readonly`\<\{ `applied`: \{ `backend`: `string`; `model`: `string` \| `null`; \} \| `null`; `applyError`: `string` \| `null`; `rules`: readonly [`PluginSeriesRule`](PluginSeriesRule.md)[]; \}\>\>

#### role

> **role**: `object`

##### role.clear()

> **clear**(`seriesId`, `scope`, `group?`): `Promise`\<`Readonly`\<\{ `backend`: `string` \| `null`; `model`: `string` \| `null`; `planGroup`: `string` \| `null`; `scope`: `string`; `updatedAt`: `number`; \}\>[]\>

###### Parameters

###### seriesId

`string`

###### scope

`string`

###### group?

`string` \| `null`

###### Returns

`Promise`\<`Readonly`\<\{ `backend`: `string` \| `null`; `model`: `string` \| `null`; `planGroup`: `string` \| `null`; `scope`: `string`; `updatedAt`: `number`; \}\>[]\>

##### role.list()

> **list**(`seriesId`): `Promise`\<`Readonly`\<\{ `backend`: `string` \| `null`; `model`: `string` \| `null`; `planGroup`: `string` \| `null`; `scope`: `string`; `updatedAt`: `number`; \}\>[]\>

###### Parameters

###### seriesId

`string`

###### Returns

`Promise`\<`Readonly`\<\{ `backend`: `string` \| `null`; `model`: `string` \| `null`; `planGroup`: `string` \| `null`; `scope`: `string`; `updatedAt`: `number`; \}\>[]\>

##### role.set()

> **set**(`seriesId`, `choice`): `Promise`\<`Readonly`\<\{ `backend`: `string` \| `null`; `model`: `string` \| `null`; `planGroup`: `string` \| `null`; `scope`: `string`; `updatedAt`: `number`; \}\>[]\>

###### Parameters

###### seriesId

`string`

###### choice

[`PluginSeriesRoleInput`](PluginSeriesRoleInput.md)

###### Returns

`Promise`\<`Readonly`\<\{ `backend`: `string` \| `null`; `model`: `string` \| `null`; `planGroup`: `string` \| `null`; `scope`: `string`; `updatedAt`: `number`; \}\>[]\>

***

### settings

> **settings**: `object`

#### get()

> **get**(`key`): [`PluginSettingValue`](PluginSettingValue.md)

##### Parameters

###### key

`string`

##### Returns

[`PluginSettingValue`](PluginSettingValue.md)

***

### skills

> **skills**: [`PluginSkills`](PluginSkills.md)

Timon skills (API 10), `skills:read` / `skills:write`. Written by id, never
a product skill, no `allowed_tools`, only the skills this plugin created
(superadmin caller aside). Errors carry a `code` (`PluginSkillErrorCode`).

***

### sql

> **sql**: [`PluginSqlDatabase`](PluginSqlDatabase.md)

The plugin's own SQLite database (API 15). Requires `storage:sql`. Named
`sql`, never `db`: no member of the surface may read as the daemon's database.

***

### storage

> **storage**: [`PluginStorage`](PluginStorage.md)

***

### system

> **system**: `object`

`system:read` (health, doctor), `system:logs` (logs). Doctor and logs need
a superadmin's request; a job reads health and doctor, never the logs.
Logs are the daemon's or the desktop shell's (never the prompts log), with
vault values masked, newest first.

#### doctor()

> **doctor**(): `Promise`\<[`PluginDoctorReport`](PluginDoctorReport.md)\>

##### Returns

`Promise`\<[`PluginDoctorReport`](PluginDoctorReport.md)\>

#### health()

> **health**(): `Promise`\<[`PluginSystemHealth`](PluginSystemHealth.md)\>

##### Returns

`Promise`\<[`PluginSystemHealth`](PluginSystemHealth.md)\>

#### logs()

> **logs**(`options?`): `Promise`\<`string`[]\>

##### Parameters

###### options?

[`PluginLogsOptions`](PluginLogsOptions.md)

##### Returns

`Promise`\<`string`[]\>

***

### traces

> **traces**: `object`

Causal traces (API 10), `missions:read`. `get` takes a trace id or a mission
id and returns the missions, tasks, messages, spans and sums the caller may
see, or `undefined`. Span payloads (tool inputs and outputs) need
`missions:transcript` and `payload: true`.

#### get()

> **get**(`id`, `opts?`): `Promise`\<`unknown`\>

##### Parameters

###### id

`string`

###### opts?

[`PluginTraceOptions`](PluginTraceOptions.md)

##### Returns

`Promise`\<`unknown`\>

***

### transports

> **transports**: [`PluginTransports`](PluginTransports.md)

***

### triggers

> **triggers**: `object`

Retire the hand-made triggers this plugin supersedes, `triggers:disable`.
Lists what the caller may see (no secret, no action body) and switches a
trigger OFF — never edits, deletes or re-enables. A trigger the caller
cannot see answers like one that does not exist; a job sees none.

#### create()

> **create**(`input`): `Promise`\<[`PluginTriggerCreated`](PluginTriggerCreated.md)\>

`triggers:write` (API 10). The trigger belongs to this plugin (owner
`plugin:<id>`); its actions are capped by the manifest, a `webhook`
action by `pluginPolicy.http`, and an unauthenticated webhook is refused.
An enabled trigger with a `task` action is refused until the plugin is
approved to spawn (signed and declaring `missions:spawn`, or listed in
`pluginPolicy.spawn.approved`), and each task it opens takes the spawn
quota shared with `missions.spawn`.
The secrets are in this reply only. Errors carry a `code`
(`PluginAutomationErrorCode`).

##### Parameters

###### input

[`PluginTriggerInput`](PluginTriggerInput.md)

##### Returns

`Promise`\<[`PluginTriggerCreated`](PluginTriggerCreated.md)\>

#### disable()

> **disable**(`triggerId`): `Promise`\<`boolean`\>

`true` when the trigger was enabled and is now disabled.

##### Parameters

###### triggerId

`string`

##### Returns

`Promise`\<`boolean`\>

#### get()

> **get**(`triggerId`): `Promise`\<[`PluginTriggerInfo`](PluginTriggerInfo.md) \| [`PluginOwnTrigger`](PluginOwnTrigger.md) \| `undefined`\>

`triggers:read` (API 10). A trigger this plugin owns comes with its definition, never a secret.

##### Parameters

###### triggerId

`string`

##### Returns

`Promise`\<[`PluginTriggerInfo`](PluginTriggerInfo.md) \| [`PluginOwnTrigger`](PluginOwnTrigger.md) \| `undefined`\>

#### list()

> **list**(): `Promise`\<[`PluginTriggerInfo`](PluginTriggerInfo.md)[]\>

##### Returns

`Promise`\<[`PluginTriggerInfo`](PluginTriggerInfo.md)[]\>

#### remove()

> **remove**(`triggerId`): `Promise`\<`boolean`\>

`triggers:write`: deletes a trigger this plugin owns; `false` for one it cannot see.

##### Parameters

###### triggerId

`string`

##### Returns

`Promise`\<`boolean`\>

#### test()

> **test**(`triggerId`, `options?`): `Promise`\<[`PluginTriggerTestResult`](PluginTriggerTestResult.md)\>

`triggers:read` for a dry run (the default), `triggers:execute` with `execute: true`. Own triggers only.

##### Parameters

###### triggerId

`string`

###### options?

[`PluginTriggerTestOptions`](PluginTriggerTestOptions.md)

##### Returns

`Promise`\<[`PluginTriggerTestResult`](PluginTriggerTestResult.md)\>

***

### ui

> **ui**: `object`

#### documents

> **documents**: [`PluginUiDocuments`](PluginUiDocuments.md)

HTML documents in a mission's conversation (API 9), `ui-documents:read` /
`ui-documents:write`. Bounded like `missions.list`: in a request, that
account's missions; in a job, the missions owned by `plugin:<id>`. A
document outside that view answers as one that does not exist. What this
plugin creates carries `origin: { kind: 'plugin', id }`; the reply is
readable on this plugin's own documents only. Errors carry a `code`
(`PluginUiDocumentErrorCode`).

#### navigate

> **navigate**: `ScopedLayout`\[`"navigate"`\]

Asks the account of the request to go to a page (API 10), `layout:propose`:
a card in the named mission's conversation they follow, never a direct
move — a plugin's browser half keeps its own `navigate`.

#### token()

> **token**(): `string`

##### Returns

`string`

***

### usage

> **usage**: `object`

Quota of the LLM accounts this machine uses. Inside a request,
the caller's subscription accounts are listed too, never another user's;
outside one (a job), none. `list`/`get` need
`usage:read`; supplying a probe needs `usage:collect`, a separate
permission because reporting numbers a user acts on is a different power
from reading them.

`{ force: true }` is a person's explicit refresh (a ↻ button), never a
polling loop: the probes skip their cache, a cached failure included. The
daemon honours it at most once every few seconds per backend; past that
it serves the cache, as without the option.

#### get()

> **get**(`backend`, `options?`): `Promise`\<[`UsageEntry`](UsageEntry.md) \| `null`\>

##### Parameters

###### backend

`string`

###### options?

[`UsageProbeOptions`](UsageProbeOptions.md)

##### Returns

`Promise`\<[`UsageEntry`](UsageEntry.md) \| `null`\>

#### list()

> **list**(`options?`): `Promise`\<[`UsageEntry`](UsageEntry.md)[]\>

##### Parameters

###### options?

[`UsageProbeOptions`](UsageProbeOptions.md)

##### Returns

`Promise`\<[`UsageEntry`](UsageEntry.md)[]\>

#### registerCollector()

> **registerCollector**(`backend`, `collect`): () => `void`

Probe for a backend the product cannot measure itself. Removed when the
 plugin unloads; refused when another plugin already covers it.

##### Parameters

###### backend

`string`

###### collect

[`UsageCollector`](UsageCollector.md)

##### Returns

() => `void`

***

### users

> **users**: `object`

Administration and system (API 10). Every permission below is SENSITIVE:
`timon plugin add` names them apart before the operator confirms. Errors
carry a `code` (`PluginAdminErrorCode`); a refused caller gets a
`PluginCallerError`, a missing permission a `PluginPermissionError`.

`accounts:read` / `accounts:manage`: a superadmin's request only, a job is
refused. No credential ever comes back, no account is created or promoted.
Roles and groups are not the core's: the plugin that serves the accounts
(`ctx.accountProvider`, `ctx.permissionSource`) keeps them.

#### get()

> **get**(`userId`): `Promise`\<[`PluginAccountUser`](PluginAccountUser.md) \| `undefined`\>

##### Parameters

###### userId

`string`

##### Returns

`Promise`\<[`PluginAccountUser`](PluginAccountUser.md) \| `undefined`\>

#### list()

> **list**(): `Promise`\<[`PluginAccountUser`](PluginAccountUser.md)[]\>

##### Returns

`Promise`\<[`PluginAccountUser`](PluginAccountUser.md)[]\>

#### setStatus()

> **setStatus**(`userId`, `status`): `Promise`\<[`PluginAccountUser`](PluginAccountUser.md)\>

##### Parameters

###### userId

`string`

###### status

`"active"` \| `"disabled"`

##### Returns

`Promise`\<[`PluginAccountUser`](PluginAccountUser.md)\>

***

### version

> `readonly` **version**: `string`

***

### webhooks

> **webhooks**: `object`

Incoming webhooks, `webhooks:receive`. `name` must be declared in the
manifest (`webhooks: [{ name, auth }]`, `auth` = a shipped signature
format: `standard`, `github`, `stripe`…); the host serves
`POST /api/plugins/hooks/<id>/<name>` and checks signature, time window,
replays and rate before the handler runs. A value the handler returns
becomes the JSON body of the 200 (API 8). The handler acts as the
account that generated the webhook's secret (`ctx.user()`), or as this
plugin's job; its TO DO writes carry `origin: { kind: 'plugin', id }`.
Resolving answers 2xx, throwing answers 5xx (the sender retries).

#### asOwner()

> **asOwner**\<`T`\>(`name`, `fn`): `Promise`\<[`PluginWebhookOwnerRun`](PluginWebhookOwnerRun.md)\<`T`\>\>

API 15. Runs `fn` in the scope a delivery of `name` has (the account
that generated its secret, unattended, TO DO writes stamped with this
plugin's origin), without waiting for the service to call: a
connector's start-up migration reaches the ideas its deliveries made.
It sees nothing a delivery would not. Call it after `on(name)`, from
`apply`, a job or a timer; inside a request or a delivery it throws (a
user's route must not act as the webhook's owner). Nothing runs, and
`{ ran: false, reason }` comes back, while no secret is set or its
owner can no longer use the plugin.

##### Type Parameters

###### T

`T`

##### Parameters

###### name

`string`

###### fn

() => `T` \| `Promise`\<`T`\>

##### Returns

`Promise`\<[`PluginWebhookOwnerRun`](PluginWebhookOwnerRun.md)\<`T`\>\>

#### on()

> **on**(`name`, `handler`): () => `void`

##### Parameters

###### name

`string`

###### handler

[`PluginWebhookHandler`](PluginWebhookHandler.md)

##### Returns

() => `void`

***

### workflows

> **workflows**: [`PluginWorkflows`](PluginWorkflows.md) & `object`

Workflows. `registerTrigger` / `registerExecutor` (API 3) extend the nodes
a workflow can use. From API 10: `workflows:read` lists and reads the
workflows and runs the caller can see (`list`, `get`, `status`);
`workflows:run` starts a published workflow and cancels a run (`run`,
`cancel`), and in a request the caller's account must hold `workflows:run`
too. A plugin never creates, edits or publishes a workflow. Bounded like
`missions.list`: a job sees the workflows owned by `plugin:<id>` (none
today). A run with nobody in front (an event handler, a webhook delivery)
takes the operator's `pluginPolicy.spawn` approval and quota, shared with
`missions.spawn`; refused, `code: 'forbidden'` and nothing runs. Errors
carry a `code` (`PluginAutomationErrorCode`).

#### Type Declaration

##### cancel()

> **cancel**(`runId`): `Promise`\<`boolean`\>

`true` when the run was live and is now cancelled.

###### Parameters

###### runId

`string`

###### Returns

`Promise`\<`boolean`\>

##### get()

> **get**(`workflowId`): `Promise`\<[`PluginWorkflowDetail`](PluginWorkflowDetail.md) \| `undefined`\>

###### Parameters

###### workflowId

`string`

###### Returns

`Promise`\<[`PluginWorkflowDetail`](PluginWorkflowDetail.md) \| `undefined`\>

##### list()

> **list**(): `Promise`\<[`PluginWorkflow`](PluginWorkflow.md)[]\>

###### Returns

`Promise`\<[`PluginWorkflow`](PluginWorkflow.md)[]\>

##### run()

> **run**(`workflowId`, `input?`): `Promise`\<[`PluginWorkflowRun`](PluginWorkflowRun.md)\>

Runs the PUBLISHED version; the run belongs to the caller.

###### Parameters

###### workflowId

`string`

###### input?

`unknown`

###### Returns

`Promise`\<[`PluginWorkflowRun`](PluginWorkflowRun.md)\>

##### status()

> **status**(`runId`): `Promise`\<[`PluginWorkflowRunStatus`](PluginWorkflowRunStatus.md) \| `undefined`\>

###### Parameters

###### runId

`string`

###### Returns

`Promise`\<[`PluginWorkflowRunStatus`](PluginWorkflowRunStatus.md) \| `undefined`\>

***

### worktrees

> **worktrees**: `object`

The git worktree of a task, `worktrees:read` (info) / `worktrees:manage`
(create, dispose; sensitive) — API 10. Bounded like `ctx.kanban`. `dispose`
only takes a task that is DONE and merged. Errors carry a `code`
(`PluginWorktreeErrorCode`).

#### create()

> **create**(`taskId`, `opts?`): `Promise`\<`Readonly`\<\{ `base`: `string` \| `null`; `branch`: `string` \| `null`; `mergedCommitSha`: `string` \| `null`; `path`: `string` \| `null`; `taskId`: `string`; \}\>\>

##### Parameters

###### taskId

`string`

###### opts?

###### base?

`string`

##### Returns

`Promise`\<`Readonly`\<\{ `base`: `string` \| `null`; `branch`: `string` \| `null`; `mergedCommitSha`: `string` \| `null`; `path`: `string` \| `null`; `taskId`: `string`; \}\>\>

#### dispose()

> **dispose**(`taskId`, `opts?`): `Promise`\<\{ `disposed`: `boolean`; \}\>

##### Parameters

###### taskId

`string`

###### opts?

###### force?

`boolean`

##### Returns

`Promise`\<\{ `disposed`: `boolean`; \}\>

#### info()

> **info**(`taskId`): `Promise`\<`Readonly`\<\{ `base`: `string` \| `null`; `branch`: `string` \| `null`; `mergedCommitSha`: `string` \| `null`; `path`: `string` \| `null`; `taskId`: `string`; \}\> \| `undefined`\>

##### Parameters

###### taskId

`string`

##### Returns

`Promise`\<`Readonly`\<\{ `base`: `string` \| `null`; `branch`: `string` \| `null`; `mergedCommitSha`: `string` \| `null`; `path`: `string` \| `null`; `taskId`: `string`; \}\> \| `undefined`\>

## Methods

### assert()

> **assert**(`permission`): `void`

Throws `PluginPermissionError` if the permission is not declared.

#### Parameters

##### permission

[`PluginPermission`](PluginPermission.md)

#### Returns

`void`

***

### assertPermission()

> **assertPermission**(`permission`): `void`

Protect a plugin-owned action. A `PluginPermission` must be in the
manifesto (same throw as `assert`). The current caller must then be
allowed that string by the M.2 evaluator (`page:/acme`, `plugin:<id>`,
`users:read`, …). No request (job) is the system identity: empty grants,
deny by default. First-run anonymous requests stay unrestricted.

#### Parameters

##### permission

`string`

#### Returns

`void`

***

### caller()

> **caller**(): [`PluginCaller`](PluginCaller.md) \| `undefined`

API 20 — whether a person, a mission or a service made the current
`ctx.router()` request (`PluginCaller`). `undefined` where `user()` has no
request to read (job, `ctx.effect`, event handler, webhook delivery) and
for the anonymous request of a machine with no account yet. A daemon older
than 20 has no `caller`: test `typeof ctx.caller === 'function'` or declare
`apiVersion: 20`.

#### Returns

[`PluginCaller`](PluginCaller.md) \| `undefined`

***

### can()

> **can**(`permission`): `boolean`

True when the permission is declared, for adaptive plugins.

#### Parameters

##### permission

[`PluginPermission`](PluginPermission.md)

#### Returns

`boolean`

***

### effect()

#### Call Signature

> **effect**(`fn`): [`PluginEffectHandle`](PluginEffectHandle.md)

Cordis effect, with the same forms as the kernel: returned functions are
 called during unload in reverse registration order and awaited when
 async. A body returning nothing is valid.

##### Parameters

###### fn

() => `void` \| [`PluginSyncEffect`](PluginSyncEffect.md)

##### Returns

[`PluginEffectHandle`](PluginEffectHandle.md)

#### Call Signature

> **effect**(`fn`): [`PluginAsyncEffectHandle`](PluginAsyncEffectHandle.md)

##### Parameters

###### fn

() => `void` \| [`PluginEffect`](PluginEffect.md)

##### Returns

[`PluginAsyncEffectHandle`](PluginAsyncEffectHandle.md)

***

### router()

> **router**(`prefix?`): `Router`

Router mounted on `/api/plugins/<id>/`, removed on unload.

#### Parameters

##### prefix?

`string`

#### Returns

`Router`

***

### user()

> **user**(): [`PluginUser`](PluginUser.md) \| `undefined`

Caller of the current `ctx.router()` request. `undefined` outside a
request (plugin job, `ctx.effect`) — there is no user account to name.

#### Returns

[`PluginUser`](PluginUser.md) \| `undefined`
