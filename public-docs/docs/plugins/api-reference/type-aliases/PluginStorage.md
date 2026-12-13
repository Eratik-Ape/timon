
<!-- Generated file. Do not edit by hand. Run npm run gen:sdk. -->

# Type Alias: PluginStorage

> **PluginStorage** = `object`

## Properties

### dir

> `readonly` **dir**: `string`

`~/.timon/plugins-data/<id>/`, created on first access.

***

### kv

> **kv**: `object`

#### del()

> **del**(`key`): `Promise`\<`void`\>

##### Parameters

###### key

`string`

##### Returns

`Promise`\<`void`\>

#### get()

> **get**\<`T`\>(`key`): `Promise`\<`T` \| `undefined`\>

##### Type Parameters

###### T

`T` = `unknown`

##### Parameters

###### key

`string`

##### Returns

`Promise`\<`T` \| `undefined`\>

#### list()

> **list**(`prefix?`): `Promise`\<`object`[]\>

##### Parameters

###### prefix?

`string`

##### Returns

`Promise`\<`object`[]\>

#### set()

> **set**(`key`, `value`): `Promise`\<`void`\>

##### Parameters

###### key

`string`

###### value

`unknown`

##### Returns

`Promise`\<`void`\>

***

### secrets

> `readonly` **secrets**: `object`

API 31 — the plugin's own secrets: a token it received, a key it was given
once. Sealed at rest with the vault's key, readable by this plugin only,
never listed by `kv.list`, never sent to a browser, dropped when another
package takes the id. Same `storage` permission as `kv`. `name` is
`^[A-Za-z0-9_.-]{1,64}$`; a value is a non-empty string of at most
8192 characters. Never log a value, even cut.

#### delete()

> **delete**(`name`): `Promise`\<`void`\>

##### Parameters

###### name

`string`

##### Returns

`Promise`\<`void`\>

#### get()

> **get**(`name`): `Promise`\<`string` \| `undefined`\>

##### Parameters

###### name

`string`

##### Returns

`Promise`\<`string` \| `undefined`\>

#### set()

> **set**(`name`, `value`): `Promise`\<`void`\>

##### Parameters

###### name

`string`

###### value

`string`

##### Returns

`Promise`\<`void`\>
