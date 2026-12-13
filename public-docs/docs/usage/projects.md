---
title: Projects
sidebar_position: 5
---

A project associates a working directory with its agents and default roles. Use it to keep work aimed at the right repository and to give coding, review and coordination tasks suitable workers.

Your projects are the **Projects** view of the **Agents** page: open **Agents** in the side menu and select **Projects** in the selector at the top of the page (see [The views of the Agents page](agents.md#the-views-of-the-agents-page)).

1. Register the project from the project controls and choose its existing directory.
2. Associate agents with it, using paths on the **daemon host**.
3. Set the agent, backend/model and permission defaults for each role you use.
4. Create a small task and check that its assignee and working directory match the project.

## The project panel

Creating a project, opening one from its card, or choosing **Project settings…** in the project menu above the chat's message box opens the project's panel at the right of the window, over the page you were on. On a phone it rises from the bottom of the screen instead. Close it with its close button, **Escape** or a click outside it.

Its head shows the project's logo, its name, its workspace and when it was last active. Its **…** menu holds **Delete** (see [Deleting a project](#deleting-a-project)). Below it, everything follows in one scroll, section after section; a section with nothing to show for the project is left out:

- **Project**: the project's form, every field open: logo, name, slug, colour, workspace, working directory and description. Each change is saved by itself: a text field when you leave it or pause typing, a choice (the workspace, **Auto**, the logo, a folder) as soon as you make it. **Saving…** then **Saved** shows beside the project's name; a change Timon refuses shows its reason under the field, with what you typed kept. **Auto**, next to the colour, puts the project back on the colour drawn from its name. The workspace is picked from a menu of your workspaces, or **None** to leave the project unsorted. The slug is set at creation and cannot be changed.
- **Archived**: a switch that archives the project, or brings it back. It saves at once, like the other fields (see [Archived projects](#archived-projects)). Left out while you create a project.
- **Agents**: the project's agents and what each one is doing. Click an agent, or the chat button at the end of its line, to open its conversation: the mission it is running, otherwise its chat.
- **To do**: one line per thing that waits for you (containers stopped, commits to push, commands waiting for your decision, a repository never published, the code index watcher stopped or never built), each with its action as a button on the right. Only what waits for you is coloured: amber for what can wait a little, red for what is broken. Then **Missions in progress**, the missions the project's agents are running, each opening its conversation.
- **Git**: the project's git line, the same as on its card: the branch, what is left to push, and its buttons (**Push**, **Publish** to create the remote repository, **git fetch**, open the remote's page). Left out when the folder is not a git repository.
- **Services**: the project's other lines, the same as on its card: the Docker containers (start, restart, stop, open their address), the code index while its module is on, and the lines plugins add (a CI, for example).
- **Usage**: the tokens the project's missions consumed over the last 7 days, one line per backend and account, with input and output apart. Tokens served from the backend's prompt cache, when it reports them, are shown as **cached**, not added to the input. The menu at the right of the label changes the period (24 hours, 7 days or 30 days). Left out while the project consumed nothing in the last 7 days.
- **Integrations**: the settings plugins add to the project.

To create a project, use **New project**: the same form opens, empty, on the name (the slug follows it until you edit it). The name and the slug are required. Fill in what you need, then click **Create the project**: a slug already used by another project, or a missing name, is shown under its field. The panel then stays open on the new project's form, which saves each change by itself from then on.

Use **Browse…** beside the working directory when creating or editing a
project to choose a folder on the machine running Timon. In the desktop app on
this computer it opens your system's folder picker; connected to another
machine, or in a web browser, it lists the folders of that machine instead:
the path at the top opens any folder above (the first part lists the drives on
Windows), a click opens a folder, and **Choose this folder** takes the one on
screen. The keyboard works too: the arrows move, Enter opens, Backspace goes up
and Escape cancels. **Hidden folders** shows the ones starting with a dot, and
the field under the path takes a pasted path (press Enter). Cancelling keeps
the current path. You can always type the path directly.

If Timon cannot use the working directory, the git and index lines of the project card are marked and their tooltip says why instead of "no working directory": **folder not found** (the path does not exist on the computer running Timon), **access denied** with the system error code (on macOS, check System Settings › Privacy & Security for folders such as Documents or Desktop), or **not a folder**. The registered path is shown next to the reason. As the owner you may still save a path that does not exist yet; Timon warns you when you do.

Inspect project configuration from the CLI:

```bash
timon project list
timon project roles PROJECT_SLUG
```

To see what a project consumed, per backend and account:

```bash
timon project usage PROJECT_SLUG --since 7d
timon project usage PROJECT_SLUG --since 24h --json
```

`--since` takes a duration (`30m`, `12h`, `7d`, `2w`), a date or an epoch in milliseconds, and defaults to 7 days. The figure adds up the turns of the missions that ran the project's tasks; a conversation opened outside the project's Kanban is not counted. Codex reports its tokens cumulatively for a session, so Timon counts the difference between two turns of the same session, not their sum. Codex turns recorded before this version are counted as reported, so a period that reaches back before the update can overstate them. Cache tokens are listed apart. It is a count of tokens, not a share of your subscription's quota.

To assign an existing agent to a role:

```bash
timon project set-role PROJECT_SLUG code PROJECT_AGENT
```

An agent whose working directory is not the project's is refused, since its tasks would create their worktrees in the wrong repository. When the sharing is intended (a generic agent, such as a researcher or an ops agent, that serves every project), add `--force`; agents do the same with `force: true` on the `project_set_role` tool. Both need the `projects:manage` permission.

```bash
timon project set-role PROJECT_SLUG research SHARED_AGENT --force
```

To register or edit a project from the terminal, and to see the workspaces it can belong to:

```bash
timon workspace list
timon project create acme-app --name "Acme" --cwd /srv/acme --workspace "Design Studio"
timon project update acme-app --speech "Customer portal"
```

The directory must already exist on the machine. A workspace you name must exist too; add `--create-workspace` to create it. An empty value (`--speech ""`) clears a field. Renaming a workspace keeps all its projects, however many times you rename it: no workspace reappears under one of its former names.

The project role is the normal default for a task; task-specific overrides are useful for exceptions. A project path is not a container path unless the daemon actually executes inside that container.

## Project cards

Each card of the **Projects** view sums up a project at a glance, in neutral colours:

- the project's avatar, with a moving ring while one of its agents is in a mission, its name, when it was last active and how many agents are at work;
- the project's agents, in the order of their role, up to six faces and then **+N**. Hover a face to read the agent's name and role; click it to open the agent's conversation;
- one line per state the project has: git (the branch and where it stands: up to date, commits to push, **unpublished**, files modified), the containers when the project has some (their address and whether they run), the code index while the grepai module is on, and the lines your plugins add (a CI build, for instance). Each line ends with its own buttons — push, fetch or publish; start, restart, stop or open the containers — and every picto and button names itself in a tooltip.

A problem colours its own line's picto only, in one muted tint for what waits and red for what is broken: the card shows at most one coloured mark, and each line still says its problem in words. Commands waiting for your decision have no line: a button at the top right of the card opens the conversation where they wait. The **…** menu, always at the top right, opens the orchestrator's conversation or a terminal in the project's folder, hides the project, and edits it. Click anywhere else on the card to open the project.

A project with no activity for more than 30 days is asleep: a stopped watcher or an index never built is not reported there.

## Projects grouped by workspace

The view groups your projects in one section per workspace, in the workspaces' order, each on a light surface of its own, a shade apart from the page, its cards one more shade apart; a last **To sort** section holds the projects that belong to none. In a section, the project you are working on comes first. Its header shows the workspace's colour and name, its number of projects and agents, how many agents are at work (with a pulsing grey dot), its lead agent, and a small curve of the missions started in it over the last seven days. The **…** menu edits or deletes the workspace. A click anywhere on the header, or on the arrow at its end, collapses the whole section to its header, or expands it again; with the keyboard, use the arrow. Timon remembers in this browser which sections you collapsed or expanded. A new workspace shows as an empty section, ready to receive projects.

A project with no activity for more than 30 days, or none ever, is asleep: it is folded into a small chip, with its logo and name, at the foot of its section. Select **Show** to unfold the sleeping projects as cards, and **Fold** to fold them again. A workspace whose projects are all asleep comes at the end of the page, dimmed and collapsed; expand it with a click on its header to see its projects as cards. Once you collapse or expand it yourself, Timon keeps your choice. While you type in the search field, nothing is folded: every section with a match is expanded and every matching project shows as a card, under its workspace; your choices come back when the search is cleared.

To move a project into another workspace, drag its card (or its chip) onto that workspace's section or its entry in the workspace bar, or onto **To sort** to take it out of any workspace. Timon asks you to confirm the move, then offers to undo it. You need permission to manage projects.

## The workspace bar

On the left of the projects, level with the first section, the workspace bar lists **All**, then every workspace with its colour and number of projects, **To sort** when some projects belong to no workspace, and last the resting workspaces, dimmed. Select a workspace to show only its projects, expanded even when it rests; the To do band then counts only them. Select **All**, or the workspace again, to see every workspace. The bar stays in view while you scroll, and Timon remembers your choice in this browser. On a narrow screen, the bar is a row above the projects that you scroll sideways.

## The To do band

At the top of the view, above the workspace bar and the sections, the **To do** band adds up what the projects shown ask of you, one box per kind of problem, spread over the whole width: what the projects' state lines report (containers stopped, branches to push with their total of commits, projects never published, and what your plugins' lines report, such as watchers stopped or projects never indexed while the code index module is on), plus the commands waiting for your decision. A box only shows when at least one project has that problem; hidden projects are left out. A box's icon is amber when the problem can wait a little, red when something is broken.

Select a box to show only its projects. A bar appears under the band with the grouped action, when there is one:

- **Start all** starts every stopped stack, and, while the code index module is on, **Restart all** restarts every stopped watcher and **Index all** builds every missing index. Timon acts on one project after the other and shows its progress; when a project fails, the bar names it with the error, and the button offers to retry the ones left.
- **Open the queue** opens your notifications, where the waiting commands are.
- A plugin's line may offer its own grouped action, run the same way.
- Branches to push and projects never published only filter the page: Timon never pushes or publishes in bulk. Push or publish each project from its card, where you confirm it.

Select **Show all**, or the box again, to see every project.

## Search, sort, layout and indications

The toolbar stands at the top right of the view. Type in the search field to show only the projects whose name, identifier or workspace matches; press **F3**, **Ctrl+F**, **Ctrl+K** or **/** (**Cmd+F**, **Cmd+K** on a Mac) anywhere on the view to put the cursor in it, its text selected. These keys replace the browser's own search on the Agents page only: on the **Canvas** they open the agent search instead.

The funnel next to the search field sorts the projects inside each workspace section; its tooltip names the current order, and its menu checks it: **Activity** (what an agent waits on, then the most recent work), **Urgency** (what needs you now, then the projects with the most problems) or **Name**. The **Indications** button shows or hides the state lines (git, the containers, a plugin's) of every card and every line of the list at once (they are hidden until you show them); the To do band still counts them. The last two buttons switch between **Cards** and **List**. In the list, each project is one line with its avatar, name, last activity, agents, state lines, main action and **…** menu, still grouped by workspace; asleep projects are shown in full, and a section collapses the same way as with cards. Timon remembers these choices in this browser.

## Archived projects

Archive a project you no longer work on without deleting it: switch **Archived** on in the project's panel. An archived project carries an **Archived** badge beside its name and is hidden from the Projects view; the **archived · N** button in the toolbar shows the archived projects again, and hides them once more. Timon remembers that choice in this browser. This is the project's stored status, not the per-browser **Hide** of the card's **…** menu.

From the terminal, or from an agent through the `project_update` tool:

```bash
timon project update acme-app --status archived
timon project update acme-app --status active
```

The tool accepts `active` or `archived` and refuses any other value.

## Docker containers

When a project's directory runs a Docker Compose stack, the project card and the chat's **Docker** widget show its containers, their local address, and **Start**, **Stop**, **Restart** and **Rebuild** buttons, for the whole stack or one container.

**Start** restarts the existing containers as they were created. If they were created on a Docker network that has since been deleted or renamed (moving a reverse proxy from `traefik_network` to `proxy_net`, for instance), Timon recreates them with `docker compose up -d` on the networks of the current Compose file. If that fails too, the error names the missing network: fix the networks declared in the Compose file, then click **Rebuild**.

## Deleting a project

Open the project's panel and choose **Delete** in its **…** menu, then confirm. If the project still has agents, Timon asks what to do with them:

- **Move them to another project**: they keep their names and memory and join the project you pick. An agent that worked in the old project's folder now works in the new project's folder.
- **Detach them**: they stay, with no project.
- **Delete them**: their identity and memory are erased. This cannot be undone.

The project's folder under your Timon home is removed with the project; your own working directory is never touched.

## Git isolation

A coding task's worktree has its own branch and files. The final merge integrates that branch into the chosen base. Check the task's worktree information before editing or integrating: sharing a project does not mean sharing one working directory.

Databases, credentials and services outside the repository remain shared. Coordinate changes to those resources separately from Git changes.

The chat's [Git stack](git.md) shows a project's branches, its commit graph with every worktree, its remotes, its pull requests and the Kanban jobs that land through them.
