---
title: Testing
sidebar_position: 16
---

Test on a dedicated Timon instance and data directory. Set `TIMON_HOME` for every process in that instance, use separate ports and do not point examples at a production daemon by accident.

## Developer admission

An unsigned plugin, which includes any plugin you write yourself, loads only in **developer mode**. Turn it on in `timon.config.json`:

```json
{"developer": {"unsignedPlugins": true}}
```

This works the same on Free and on a paid licence. When the setting is absent or `false`, unsigned packages are installed but not loaded. A pure team pack, which holds no code, is the exception: it loads unsigned without this setting ([Team pack](team.md#what-an-unsigned-pack-does)).

A superadmin can also use the switch in **Settings › Plugins › Developer mode**, which applies at once ([Developer mode](../usage/plugins-gallery.md#developer-mode-load-unsigned-plugins)). An edit of `timon.config.json` that turns the mode off also applies at once: unsigned plugins stop within a couple of seconds. An edit that turns it on applies when Timon restarts.

:::warning Timon 0.1.7 and earlier
In Timon 0.1.7 and earlier, a Free installation installs an unsigned plugin but does not load it, whatever the value of `developer.unsignedPlugins`. Loading it on Free needs a later version; until you have one, an unsigned plugin loads only on an installation where a licence key is activated.
:::

:::warning What developer mode does not open
A licence with a fixed plugin composition refuses unsigned plugins even with this setting. An altered package, whose `SIGNATURE` no longer matches its files, is always refused. A plugin with `license.required: true` must also be permitted by the licence.
:::

## Installation loop

```bash
timon plugin add ./my-plugin
timon plugin list
timon plugin verify YOUR_PLUGIN_ID
timon plugin disable YOUR_PLUGIN_ID
timon plugin enable YOUR_PLUGIN_ID
```

Installation accepts npm specifications, archives or local directories and runs npm with `--ignore-scripts`. Build the package before installing it. Inspect the permission confirmation even for a package with no requested permissions: in-process host code is still code execution.

### Editing a plugin while Timon runs

Timon watches the source files of every installed plugin. Save a change to any file of the host half — the entry or a file it imports, such as `lib/core.js` — and the plugin is remounted within a couple of seconds, with no daemon restart. A plugin linked from your working copy in developer mode is picked up the same way. Only files inside the plugin's own directory are reloaded; a file imported from outside it, or from `node_modules`, keeps its first version until the daemon restarts.

## Tests that run without Timon

Your plugin's own tests run with Node.js's test runner, outside Timon. `@timon-ai/sdk` gives them the types of the contract. A provider or a dictation engine also has a conformance bench, `@timon-ai/provider-testing`: the checks Timon applies to its own providers and engines, run on a recorded transcript or on fake audio, with no CLI, no account and no network ([provider bench](providers.md#test-your-provider-with-the-conformance-bench), [dictation bench](dictation.md#test-it)). Both are development dependencies:

```bash
npm install --save-dev @timon-ai/sdk @timon-ai/provider-testing
node --test test/
```

Take the bench whose minor version matches your SDK: `0.31.x` of both describes API 31 ([Which version](overview.md#which-version)). The SDK is under the MIT licence. The bench is under AGPL-3.0 with the plugin exception: it stays in `devDependencies`, and your package's `files` leaves your tests and the bench out of what you ship ([Licences](overview.md#licences)).

## Verify actual behaviour

- Install the package through the real loader and inspect its reported state.
- Exercise host routes with two different users; confirm caller scoping.
- Exercise missing permission, denied policy and absent-secret paths.
- Before sending the package, run the [pre-ship check](distribution.md#pre-ship-check) on a clean instance.
- Disable and enable the plugin; confirm routes, registrations, subscriptions and timers are cleaned up.
- Move a widget, reload and confirm placement; test multiple stable keys.
- Test light/dark themes, keyboard controls, narrow layouts and error states.
- Supply fake external services or injectable test doubles; tests should not need real paid API keys.

In a clone of the [public repository](https://github.com/ai-timon/timon), the runtime includes plugin example and backend contract tests under `orchestrator/src/plugins/examples.test.ts` and `orchestrator/src/backends/contract.test.ts`. A copied fixture alone does not prove that a plugin can pass admission and run through the actual loader.
