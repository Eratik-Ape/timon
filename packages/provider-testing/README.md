# @timon-ai/provider-testing

The conformance bench for [Timon](https://timon-ai.com) provider and dictation
plugins: the checks Timon applies to its own providers, run on your dialect from
a recorded transcript, with no CLI, no account and no network.

## Install

```bash
npm install --save-dev @timon-ai/provider-testing @timon-ai/sdk @types/node
```

`@types/node` is a required peer dependency of both packages: their
declarations name Node's types.

**A test-only package.** Add it to the development dependencies of your plugin,
never to its dependencies, and never ship it with the plugin. Your plugin is
written against [`@timon-ai/sdk`](https://www.npmjs.com/package/@timon-ai/sdk)
(MIT) alone: the provider runtime reaches it through `ctx.provider.runtime` once
Timon loads it.

## Use

```js
import { test } from 'node:test'
import { createProviderContext, defineConformanceTests, dialectConformance, loadTranscript } from '@timon-ai/provider-testing'
import { apply } from '../lib/index.js'

const ctx = createProviderContext()          // a stand-in ctx, with a copy of the daemon's runtime
apply(ctx)                                   // your plugin registers its dialect, as in Timon
defineConformanceTests(test, dialectConformance(ctx.registered.dialect('my-llm'), { id: 'my-llm' }, {
  transcript: loadTranscript('test/fixtures/turn.jsonl'),   // recorded from the real CLI
  sessionId: 'abc-123', cmd: 'my-cli', model: 'my-model-1',
}, { cwd: process.cwd() }))
```

| Export | What it does |
|---|---|
| `createProviderContext()` | A stand-in `ctx` for a provider plugin, carrying a copy of the daemon's provider runtime. |
| `dialectConformance(…)`, `defineConformanceTests(test, …)` | The checks a dialect must pass, as `node:test` cases. |
| `loadTranscript(path)` | Reads a recorded CLI transcript (JSON lines). |
| `dictationEngineChecks` | The same bench for a dictation engine. |

The examples of the repository (`plugin-provider`, `plugin-provider-cursor`,
`plugin-remote-backend`, `plugin-dictation` under
[`examples/`](https://github.com/ai-timon/timon/tree/main/examples)) each run it in
`test/conformance.test.mjs`.

## Versions

The version reads `0.<API>.<fix>`, like `@timon-ai/sdk`: the **minor** is the
plugin API version the bench checks against (`0.31.x` checks API 31), the
**patch** a fix that changes no contract, which starts again at 0 when the API
version rises. Take the bench whose minor matches the SDK you build with.

## Documentation

- Testing a provider: <https://docs.timon-ai.com/plugins/testing>
- Writing a provider: <https://docs.timon-ai.com/plugins/providers>
- Source and issues: <https://github.com/ai-timon/timon/tree/main/packages/provider-testing>

## Licence

This package is licensed under **AGPL-3.0-only, with the plugin exception** (see
[`LICENSE`](LICENSE) and
[`LICENSING.md`](https://github.com/ai-timon/timon/blob/main/LICENSING.md)). It
carries a copy of the daemon's provider runtime (session engine, codecs, the ACP
client) so that your tests drive your dialect the way the daemon does, and that
code is part of Timon. Running it in your tests does not make your plugin a work
based on Timon; shipping it inside the plugin would.
