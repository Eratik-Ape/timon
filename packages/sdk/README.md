# @timon-ai/sdk

TypeScript contracts for [Timon](https://timon-ai.com) plugins: the context a
plugin receives (`ctx`), the manifest it declares in its `package.json`, the
types of the platform modules its browser half imports, and the types and
constants an LLM provider is written against.

The package carries types and a handful of constants, nothing else: what a
plugin does at run time comes from the Timon daemon that loads it.

## Install

```bash
npm install --save-dev @timon-ai/sdk @types/node
```

`@types/node` is a required peer dependency: the declarations name Node's
types (streams, processes, buffers), so TypeScript needs them to read the SDK.
npm 7 and later install it with the SDK when your project has none.

A development dependency is enough when your plugin only imports types
(`import type …`). If it imports one of the few values at run time
(`PLUGIN_API_VERSION`, `apiError`, the constants of `/provider`), add it to
`dependencies` instead.

## Entry points

| Import | What it holds |
|---|---|
| `@timon-ai/sdk` | The host contract: `PluginContext` and its facades, `PluginManifest`, `PLUGIN_API_VERSION` (also exported as `apiVersion`) and `apiError`, the shape of a route error the web app translates. |
| `@timon-ai/sdk/provider` | What a provider is written against: the dialect and provider definition types, and the contract's constants. The behaviour (codecs, session drivers, the ACP client) reaches a provider through `ctx.provider.runtime`. |
| `@timon-ai/sdk/ui` | Types of the platform modules a plugin's browser bundle imports (`@timon/ui`, …), served by Timon at run time. Types only. |

```ts
import type { PluginContext } from '@timon-ai/sdk'

export function apply(ctx: PluginContext) {
  ctx.log.info('hello from my plugin')
}
```

Provider plugins test their dialect with
[`@timon-ai/provider-testing`](https://www.npmjs.com/package/@timon-ai/provider-testing),
a separate, test-only package.

## Versions

The version reads `0.<API>.<fix>`:

- the **minor** is the plugin API version the SDK describes
  (`PLUGIN_API_VERSION`). `0.31.x` describes API 31. Declare that number, or a
  lower one, as `timon.apiVersion` in your plugin's `package.json`; a Timon
  daemon loads any plugin whose `apiVersion` is at most its own;
- the **patch** is a fix that changes no contract: a comment, a declaration
  that was wrong, packaging. It starts again at 0 when the API version rises.

An API version only adds: a newer SDK still describes every capability of the
older ones.

## Documentation

- Getting started: <https://docs.timon-ai.com/plugins/quickstart>
- API reference: <https://docs.timon-ai.com/plugins/api-reference/>
- Source and issues: <https://github.com/ai-timon/timon/tree/main/packages/sdk>

## Licence

MIT (see [`LICENSE`](LICENSE)). A plugin written against this package can be
published under any licence.
