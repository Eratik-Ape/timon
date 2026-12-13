---
title: Antigravity
sidebar_position: 13.5
---

Timon can run agents on **Google Antigravity**, through its command-line tool `agy`. It drives `agy acp` over the Agent Client Protocol; `agy` keeps its own Google sign-in, and Timon never sees or stores it.

:::info Google's terms
Section 6 of Google's [Antigravity terms](https://antigravity.google/terms/) allows running the unmodified `agy` through its supported interfaces: wrapped by another interface over the Agent Client Protocol, called as a tool or subagent from another orchestrator, or in headless mode. Chats, delegated missions, Kanban tasks and scheduled runs on Antigravity are all covered.

The same section forbids using `agy`'s sign-in outside `agy`, modifying `agy` or using it as a bare model proxy, and sharing one person's plan between several people. Timon never reads the sign-in and runs `agy` as an agent. On an instance shared by several people, Antigravity runs on the one Google account `agy` is signed in to on that machine: keep it to the person that account belongs to.

On a personal Google account, Google may use your conversations to improve its models (section 5) unless you turn this off in your Google account settings. Keep that in mind before you send it confidential code.
:::

## What you need

A **personal Google account** signed in to `agy`: the free plan works, and a Google AI Pro or Ultra plan raises its limits. Timon runs Antigravity on that sign-in only. A Gemini API key, Gemini Enterprise Agent Platform credentials and a Gemini Enterprise sign-in are not supported: the first two are billed by the token, and Timon runs AI tools on their subscriptions.

## Set it up

1. Install `agy` with Google's installer, or open **Antigravity (Google)** in **Settings → AI models → Providers** and click **Install** in its **Program** section, which runs the same command:

   ```bash
   # macOS and Linux
   curl -fsSL https://antigravity.google/cli/install.sh | bash
   ```

   ```powershell
   # Windows (PowerShell)
   irm https://antigravity.google/cli/install.ps1 | iex
   ```

2. Sign in to `agy`, in a terminal, under the OS account that runs Timon: run `agy` once and follow its sign-in with your personal Google account. The **Connect** button of the provider's page types `agy` in Timon's terminal for you. If you already use `agy`, you are signed in: there is nothing more to do.

   ```bash
   agy
   ```

   `agy` keeps its sign-in in the system keychain, and Timon's agents read it there.

   The provider's page shows Antigravity as connected once Timon has seen `agy` use the sign-in. Only `agy` reads the keychain, so Timon checks through the same short `agy` start as the [quota gauge](#quota), at most every 15 minutes; a sign-in `agy` saved as a file (`~/.gemini/antigravity-cli/antigravity-oauth-token`, written when the keychain is out of reach) counts at once. With the quota gauge switched off, Timon starts no `agy` for the check, and the page shows the connection after an Antigravity mission has run.

   On Linux, the keychain is reached over a Unix socket (the D-Bus session bus), and **Mission isolation** (**Settings → System → Security**) blocks Unix sockets by default wherever it can fence missions, except for an agent in **Bypass permissions**. An Antigravity mission it fences cannot reach the keychain: it stops with "sign in first", saying that the file protection keeps it from the keychain. To let it in, turn on **Let Antigravity use the system keychain** in the **Settings** section of the Antigravity page (**Settings → AI models → Providers**), or run the agent in **Bypass permissions**. The switch is off by default, and only the operator can change it: once on, Antigravity missions can read the system keychain, and the other secrets kept in it, through the Unix sockets the isolation then opens to them. With isolation off or on a machine that cannot fence missions, `agy` reads the keychain as it does in your terminal, switch or not. macOS and Windows need nothing.

3. Restart Timon. **Antigravity (Google)** then appears in the model selectors.

Antigravity is on as soon as `agy` is installed. To set it aside, switch it off at the top of its page in **Settings → AI models → Providers**: while it is off, Timon starts no `agy`, so no model list and no quota reading.

Timon looks for `agy` on the service's PATH, in `~/.local/bin` on Linux and macOS, and in `%LOCALAPPDATA%\agy\bin` on Windows, which is where Google's installers put it.

If Antigravity does not appear, run `timon doctor`: it tells you whether the `agy` command was found. A command installed somewhere else may be missing from the service's PATH; set `host.binaries.agy` to its absolute path in that case. If a mission stops with "sign in first", run `agy` in a terminal on the machine that runs Timon and sign in, then retry. If the message says the file protection keeps Antigravity from the keychain, see the Linux note in [Set it up](#set-it-up).

Antigravity is also listed in the [ACP registry](../plugins/providers.md#agents-from-the-acp-registry), as **Google Antigravity**. That one is a separate download with a sign-in of its own; the backend on this page uses the `agy` you installed and its sign-in.

## Models

Timon does not pick a model for Antigravity: the default is `agy`'s own. The model picker lists what your plan offers (Gemini Flash at three thinking levels, and Claude and GPT-OSS models on the tested account). The list is asked from `agy` and refreshed at most every 12 hours; asking starts `agy` briefly, which leaves one empty conversation in its own history. A Gemini model also offers a **Thinking level**.

## Quota

The LLM quotas widget and the strip under the chat composer show Antigravity's quota: one gauge per model group of your plan (for example **Gemini Models** and **Claude and GPT models**), each with the share of its weekly limit already used and when it resets. The models of a group share one weekly limit.

To read it, Timon starts `agy` for about a second, asks it for the figures, then stops it. `agy` fetches them with its own sign-in: Timon reads no token and contacts no Google server itself. Reading the quota uses none of it. `agy` saves the short session Timon opens as an empty conversation; Timon has `agy` delete that one conversation right after the reading. Once per start, it also has `agy` delete the empty conversations earlier versions left: only conversations that were opened in Timon's own folder, never received a message and were untouched for an hour, so your own conversations are never touched. A reading is reused for 15 minutes; the widget's ↻ button asks again.

The gauge is **experimental**: `agy` gives its quota through an internal interface that Google does not document, so a later version may change it. It is on by default. To turn it off, open **Antigravity (Google)** in **Settings → AI models → Providers** and switch off **Quota gauge** in its **Settings** section: Timon then starts no `agy` to read the quota, and Antigravity shows no figures, like a provider that reports none. Agents keep working either way.

- **Not signed in**: `agy` has no sign-in Timon can use. Run `agy` and sign in, as in [Set it up](#set-it-up), under the OS account that runs Timon. Timon never starts the sign-in itself, so it never opens a Google page in your browser; after signing in, press ↻ on the gauge (it checks again on its own every 15 minutes). `agy` keeps its sign-in in the system keychain, which Timon cannot reach when it runs outside your desktop session (started as a Windows service, a macOS launch daemon, or a Linux service with no session bus): the gauge then says Antigravity is not signed in, even though `agy` works in your terminal.
- **Unknown**: `agy` did not answer in time, or answered in a way Timon does not recognise. Timon shows no figure rather than a zero. An `agy` too old to report its quota asks you to update it.
- **Server left running**: `agy` exited and left its local server running, and Timon could not stop it. That server answers any program on your machine without a password, so Timon stops reading the quota on its own: end the remaining `agy` process (Task Manager, Activity Monitor or `kill`), then press ↻.

## What agents can do

Antigravity runs in the `agy` mode that matches the agent's permission mode:

| Permission mode | `agy` mode | What `agy` still asks about |
|---|---|---|
| **Bypass permissions** | `accept-edits` | Commands, MCP tools and writes outside the project; Timon allows them without a card, except what the agent's denied tools cover |
| **Accept edits** | `accept-edits` | Commands and MCP tools; edits in the project go through |
| **Plan** | `plan` | Every edit, command and MCP tool |
| **Default** | `default` | Every edit, command and MCP tool |

**Auto** is not offered for Antigravity. Timon's Auto hands each action to the CLI's own judge, and `agy`'s review is too lenient to be that judge: with `agy` 1.5.25 it let through, without asking, writes outside the project (another folder, the home folder), a force-push and the deletion of a folder next to the project. An Antigravity agent set to Auto, or given no mode, runs in **Accept edits**, and new Antigravity agents start there.

Under **Accept edits**, each command or MCP tool `agy` asks about gets a card, refused at once on a mission nobody watches, unless the agent's allowed tools cover it (see below) ([Permission mode of a conversation](./missions.md#permission-mode-of-a-conversation)).

Under **Bypass permissions**, no card ever opens: Timon allows each command, MCP tool or write outside the project that `agy` asks about, and notes it in the thread. Only the agent's own **Denied tools** still hold: a command or tool they cover is refused, the agent is told not to reach the same result another way, and `agy` ends its turn there. The commands Timon forbids on other backends in every other mode (`sudo`, restarting the Timon service…) are not refused in Bypass.

### Approve everything inside Antigravity (at your own risk)

By default, **Bypass permissions** keeps the gate in Timon's hands, as above. If you want `agy` to stop asking altogether, open **Antigravity (Google)** in **Settings → AI models → Providers** and turn on **Let Bypass permissions approve everything inside Antigravity** in its **Settings** section. The switch is off by default.

When it is on, an Antigravity agent in **Bypass permissions** starts `agy acp` with `--dangerously-skip-permissions`, the flag `agy` documents to approve every tool permission request without prompting. Other modes are not affected: **Accept edits**, **Default** and **Plan** keep their cards, and a daemon one-shot (a summary, for instance) never gets the flag. The setting is read at each launch, so a mission already running keeps the mode it started in.

What you give up, and what stays:

- `agy` answers its own requests: Timon no longer sees the commands, so the agent's **Denied tools** stop applying, and the thread no longer notes what was allowed.
- **Mission isolation** (the file protection around the process, **Settings → System → Security**) stays applied exactly as before.
- Everything the agent does runs on your Google account. You take every risk of it, including any restriction or ban by Google, with no liability on Timon. Read [Google's terms](https://antigravity.google/terms/) first.

**Auto** stays unavailable for Antigravity, for the reason given above.

Once Timon allows a command, `agy` runs it outside its own terminal sandbox, with the network and the repository's `.git` within reach: `npm install`, `git commit` and `git push` work. Reads and edits in the project never ask, in **Bypass permissions** and **Accept edits**.

What `agy` asks about appears as an **Allow / Deny** card, or is settled by Timon's permission mode without one: **Allow** lets that one action through, **Deny** refuses it and Antigravity carries on without it. On a shell command or a file edit, **Allow for this session** and **Always allow** let Timon answer the next ones it covers without a card ([what an approval covers](./agents.md#allow-for-this-session-always-allow)). On an autonomous mission with nobody to answer, a card left open ends in a refusal after the usual delay.

`agy acp` ignores the rules of its own `settings.json` (`permissions.allow` and `permissions.deny`). To let an Antigravity agent run a command or an MCP tool without a card, or to forbid one, use the agent's **Allowed tools** and **Denied tools** (Permissions tab of the agent, or `timon agent update <name> --allowed-tools … --disallowed-tools …`), written as for Claude Code:

| Rule | What it covers |
|---|---|
| `Bash(dir)` | exactly `dir` |
| `Bash(git commit:*)` | `git commit` followed by anything, or nothing |
| `PowerShell(Get-ChildItem *)` | `Get-ChildItem` followed by anything, or nothing |
| `Bash` | every command |
| `mcp__timon__agent_list` | that tool of the `timon` MCP server |
| `mcp__grepai__*` | every tool of the `grepai` MCP server |

Timon reads the command line `agy` gives (or the title it puts on the call). The program's case and its `.exe` or `.cmd` suffix do not matter. A line of several commands (`&&`, `;`, `|`) is allowed only when each of them is, and a line that writes into a file (`>`) or runs a substitution (`$(…)`) still gets its card. An allowed command or tool goes through in **Default** and **Accept edits**, on a mission nobody watches too; in **Plan** it still gets its card. A denied one (for example `Bash(rm:*)` or `PowerShell(Remove-Item:*)`) is refused before any card, in every mode, **Bypass permissions** included. A denied rule also catches the command after `env`, `sudo` or a path (`/bin/rm`). List each name you mean: `Bash(rm:*)` does not cover PowerShell's `Remove-Item`. A write into another project's folder still gets its card, whatever the agent allows.

Replies stream into the chat and tool calls appear with their results. **Stop** in a chat ends the current turn and keeps the conversation. After a restart, the mission reopens its Antigravity conversation without replaying the old messages. Timon's MCP servers and the ones configured for the agent, stdio or HTTP, are handed to Antigravity. `agy` shows its model the MCP tools of a session only up to a size budget, about 57 KB of tool descriptions in all, so Timon's own servers give Antigravity a compact catalogue: every tool, with a short description. The model reads a tool's full help with the `tool_help` tool of the `timon` server.

## Limitations

- **The agent's own MCP servers share the tool budget.** Timon's servers and the project's code index fit in `agy`'s budget together. Each MCP server you add to an Antigravity agent takes some of what is left, and past the budget `agy` hides the largest tools from its model, Timon's included. Keep an Antigravity agent's own servers few.

- **The quota gauge relies on an internal interface of `agy`.** It was checked with `agy` 1.5.9; a later version may change it, and the gauge then shows the quota as unknown until Timon follows.
- **Checked on Linux only.** Google's installers cover macOS and Windows, but Timon was not tried there yet. Report what you see.
