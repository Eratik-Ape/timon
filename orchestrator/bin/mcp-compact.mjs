/**
 * The compact catalogue of Timon's own MCP servers (`timon`, `timon_ask`, `timon-browser`, `chrome`).
 *
 * Some CLIs declare only a byte budget of MCP tool schemas to their model. Antigravity's `agy` 1.5.25 declares
 * about 57 KB of serialised tools (name, description, input schema) for all servers together, smallest first,
 * and declares no dispatcher for the rest when the servers come through ACP `session/new`: a tool past the
 * budget cannot be called at all. The normal catalogue weighs about 160 KB. Such a CLI's provider asks for the
 * compact one (`ProviderMcpOptions.compactCatalog`), and the daemon starts these servers with
 * `TIMON_MCP_COMPACT=1`.
 *
 * In it every tool is still listed, under its own name (the per-tool permission rules keep working), with a
 * short description and a pared-down schema: types, enums, required fields and nesting stay; descriptions of
 * parameters, bounds, patterns, defaults and `additionalProperties` go. A schema without its descriptions alone
 * already weighs about 44 KB for the four servers, so the descriptions get what is left. What a tool does does
 * not change, and the daemon still validates every argument. The full manual stays in the normal catalogue,
 * which `tool_help` reads back for one tool of the `timon` server.
 */

/** The variable the daemon sets on each of its own servers (`providerMcpPlan`). */
export const COMPACT_ENV = 'TIMON_MCP_COMPACT';

/** Whether this server process serves the compact catalogue. */
export function compactRequested(env = process.env) {
  return env[COMPACT_ENV] === '1';
}

/**
 * A schema reduced to what a model needs to build a valid call. A union (`anyOf`, `oneOf`) becomes the union of
 * its branch types: its branches only differ by an enum or a pattern, which the daemon checks.
 */
export function compactSchema(schema) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return schema;
  const branches = schema.anyOf ?? schema.oneOf;
  if (Array.isArray(branches)) {
    const types = [...new Set(branches.flatMap((branch) => [branch?.type].flat()).filter((type) => typeof type === 'string'))];
    return types.length ? { type: types.length === 1 ? types[0] : types } : {};
  }
  const out = {};
  if ('type' in schema) out.type = schema.type;
  if (Array.isArray(schema.enum)) out.enum = schema.enum;
  // `properties: {}` says nothing a bare `type: object` does not: a tool with no argument drops it.
  if (schema.properties && typeof schema.properties === 'object' && Object.keys(schema.properties).length) {
    out.properties = Object.fromEntries(Object.entries(schema.properties).map(([key, value]) => [key, compactSchema(value)]));
    if (Array.isArray(schema.required) && schema.required.length) out.required = schema.required;
  }
  if (schema.items) out.items = compactSchema(schema.items);
  return out;
}

/** The first sentence of a normal description: the fallback of a tool its server's table forgot. */
function firstSentence(text) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  const end = flat.search(/[.!?](\s|$)/);
  const sentence = end === -1 ? flat : flat.slice(0, end + 1);
  return sentence.length > 100 ? `${sentence.slice(0, 99)}…` : sentence;
}

/**
 * One tool in its compact form. `entry` is its line of the server's table: the short description, or
 * `{ d, p }` with the descriptions of the few top-level parameters a model cannot guess.
 */
export function compactTool(tool, entry) {
  const short = typeof entry === 'string' ? { d: entry } : entry ?? { d: firstSentence(tool.description) };
  const inputSchema = compactSchema(tool.inputSchema ?? { type: 'object', properties: {} });
  for (const [key, text] of Object.entries(short.p ?? {})) {
    if (inputSchema.properties?.[key]) inputSchema.properties[key] = { ...inputSchema.properties[key], description: text };
  }
  return { name: tool.name, ...(tool.title ? { title: tool.title } : {}), description: short.d, inputSchema };
}

/** A server's whole list in its compact form, in the same order. */
export function compactTools(tools, table) {
  return tools.map((tool) => compactTool(tool, Object.hasOwn(table, tool.name) ? table[tool.name] : undefined));
}

/** Only in the compact catalogue of the `timon` server: the normal definition of one of its tools. */
export const TOOL_HELP = {
  name: 'tool_help',
  title: 'Read a tool\'s full help',
  description: 'Full schema and examples for a tool.',
  inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
};

/** The answer of `tool_help`, read in the normal catalogue `tools`. */
export function toolHelp(tools, name) {
  const tool = tools.find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`Unknown tool: ${name}. The tools are those listed by this server.`);
  return { name: tool.name, description: tool.description, inputSchema: tool.inputSchema };
}

/**
 * The `timon` server's short descriptions. A tool added to the catalogue gets its line here; the budget test
 * (`mcp-compact-catalog.test.ts`) fails on a missing line or on a catalogue past the budget.
 */
export const TIMON_COMPACT = {
  agent_list: 'List agents: exact names, roles, projects.',
  kanban_add: 'Create a Kanban task for an agent. Leave backend and model empty: the project role picks them.',
  kanban_update: 'Edit a Kanban task; only the fields passed change.',
  kanban_mark_as_done: {
    d: 'Close the task you are running as done (no id needed). Call it when your task is finished.',
    p: { comment: 'What was done, for the orchestrator.', summary: 'One or two plain sentences for the user.' },
  },
  kanban_mark_as_failed: { d: 'Close the task you are running as blocked.', p: { reason: 'Why, precisely.' } },
  kanban_list: 'List Kanban tasks as short rows.',
  kanban_delete: 'Delete a Kanban task.',
  series_fallback_set: 'Set a series fallback backend for a scope.',
  series_role_set: 'Set a series backend and model for a task type.',
  series_role_list: 'A series\' role choices.',
  series_fallback_list: 'A series\' fallback plan.',
  agent_send_message: 'Send a message to another agent\'s inbox (name from agent_list).',
  agent_recv_messages: 'Read your inbox.',
  agent_pick_message: 'Mark an inbox message picked.',
  project_todo_list: 'List a project\'s TO DO ideas.',
  project_todo_add: 'Park an idea in the TO DO notebook. Runs nothing.',
  project_todo_update: 'Edit a TO DO idea.',
  project_todo_promote: 'Turn a TO DO idea into a Kanban task.',
  project_todo_attachments_list: 'Files of a TO DO idea.',
  project_todo_attachments_add: 'Attach a local file to a TO DO idea.',
  project_todo_attachments_remove: 'Remove a file of a TO DO idea.',
  project_todo_delete: 'Delete a TO DO idea.',
  trigger_create: 'Create a trigger: cron, webhook or event.',
  trigger_list: 'List triggers.',
  trigger_test: 'Test a trigger, dry run by default.',
  trigger_remove: 'Delete a trigger.',
  memory_rule_add: 'Memorise a rule durably: one actionable sentence.',
  memory_rule_list: 'List memory rules.',
  docs_search: 'Search local Timon docs.',
  docs_read: 'Read a Timon docs page.',
  mission_search: 'Search past missions.',
  trace_get: 'Read a trace.',
  workflow_list: 'List workflows.',
  workflow_status: 'Read a workflow run.',
  workflow_run: 'Run a workflow.',
  workflow_get: 'Read a workflow.',
  workflow_node_types: 'Workflow node types.',
  workflow_propose: 'Propose a workflow.',
  workflow_node_done: 'Complete the current workflow node.',
  mission_message_get: 'Full text of a message.',
  chat_show_media: 'Show an image or a video in your chat.',
  chat_post_message: 'Post a markdown message in your chat.',
  terminal_propose: 'Ask the user to run ONE command you cannot run: sudo, a password, a restart.',
  mission_spawn: 'Start an isolated mission for another agent (name from agent_list).',
  agent_create: 'Create or replace an agent.',
  agent_set_avatar: 'Set an agent\'s picture.',
  project_create: 'Register a project.',
  project_update: 'Edit a project.',
  project_demo_create: 'Create the demo project.',
  workspace_list: 'List workspaces.',
  timon_http_call: 'Broker HTTP with a vault secret. For files see tool_help.',
  secret_create: 'Deposit a new secret.',
  secret_request: 'Request a secret through a masked card.',
  agent_update: 'Update an agent; only the fields passed change.',
  agent_set_look: 'Change an agent\'s mascot look.',
  agent_delete: 'Delete an agent.',
  agent_trash_list: 'Deleted agents.',
  agent_trash_restore: 'Restore a deleted agent.',
  agent_rename: 'Rename an agent.',
  agent_set_scope: 'Set an agent\'s memory scope.',
  agent_doc_list: 'An agent\'s identity docs.',
  agent_doc_get: 'Read an identity doc.',
  agent_doc_put: 'Write an identity doc.',
  agent_doc_rm: 'Delete an identity doc.',
  agent_extra_dirs: 'An agent\'s extra folders.',
  backends_list: 'Available backends and models.',
  skill_list: 'List skills.',
  skill_get: 'Read a skill.',
  skill_attachment_list: 'Skill attachments.',
  skill_attach: 'Attach a skill.',
  skill_detach: 'Detach a skill.',
  skill_resolve: 'The skills of an agent.',
  skill_reads: 'Skill reads of an agent.',
  skill_put: 'Write a skill.',
  skill_rm: 'Delete a skill.',
  mcp_server_list: 'List MCP servers.',
  mcp_server_get: 'Read an MCP server.',
  mcp_server_put: 'Declare an MCP server.',
  mcp_server_rm: 'Delete an MCP server.',
  mission_send: 'Send a follow-up to a mission.',
  mission_steer: 'Redirect a mission\'s running turn.',
  mission_status: 'Read a mission.',
  mission_wait: 'Wait for a mission\'s turn.',
  mission_kill: 'Stop a mission.',
  stop_scope: 'Stop an agent or a project.',
  mission_permission_mode_get: 'A mission\'s permission mode.',
  mission_permission_mode_set: 'Set a mission\'s permission mode.',
  mission_summarize: 'Summarise a mission.',
  mission_fork: 'Continue a mission on another agent.',
  mission_egress: 'A mission\'s outbound connections.',
  mission_reindex: 'Rebuild the mission index.',
  trace_backfill: 'Backfill trace spans.',
  kanban_get: 'Read one Kanban task.',
  kanban_attach_series: 'Attach a task to a series.',
  kanban_retry: 'Retry a blocked task now.',
  series_fallback_clear: 'Clear a series fallback.',
  series_role_clear: 'Clear a series role.',
  worktree_info: 'A task\'s worktree.',
  worktree_create: 'Create a task\'s worktree.',
  worktree_dispose: 'Remove a task\'s worktree.',
  pr_open: 'Open a job\'s pull request.',
  pr_land: 'Land a job kept on its branch.',
  pr_branch: 'A job\'s branch and worktree.',
  pipeline_list: 'List pipelines.',
  pipeline_get: 'Read a pipeline.',
  pipeline_create: 'Create a pipeline.',
  pipeline_run: 'Run a pipeline.',
  pipeline_run_status: 'A pipeline run.',
  pipeline_delete: 'Delete a pipeline.',
  routine_list: 'List routines.',
  routine_create: 'Create a routine.',
  routine_update: 'Edit a routine.',
  routine_delete: 'Delete a routine.',
  project_list: 'List projects.',
  project_roles: 'A project\'s roles.',
  project_set_role: 'Assign a project role.',
  project_integration_get: 'How a project\'s jobs land.',
  project_integration_set: 'Set how a project\'s jobs land.',
  memory_rule_rm: 'Delete a memory rule.',
  memory_search: 'Search memory.',
  memory_overview: 'Memory counters.',
  memory_show: 'Read memory files.',
  notify: 'Notify the user: report or alert.',
  agent_reply: 'Reply to an inbox message.',
  browser_recording_get: 'Read a browser recording.',
  browser_annotations_get: 'Read browser annotations.',
  browser_annotations_resolve: 'Close a browser annotation.',
  plugin_list: 'List plugins.',
  plugin_set_enabled: 'Switch a plugin on or off.',
  doctor: 'Machine diagnostic.',
  health: 'Resource state.',
  backup_status: 'Backup state.',
  backup_enable: 'Enable backups.',
  widgets_get: 'A view\'s widgets.',
  widgets_propose: 'Propose widgets.',
  widgets_preset_save: 'Save a widget preset.',
  computer_use_propose: 'Propose computer use.',
  islands_get: 'A view\'s islands.',
  islands_propose: 'Propose islands.',
  islands_preset_save: 'Save an island preset.',
  islands_arrangements_list: 'Named island layouts.',
  islands_arrangement_save: 'Save an island layout.',
  ui_routes: 'App pages.',
  ui_navigate: 'Send the user to a page.',
  nav_get: 'The side menu.',
  nav_propose: 'Propose a side menu.',
  onboarding_profile_get: 'Onboarding profile.',
  onboarding_profile_set: 'Record the onboarding profile.',
  setup_request_avatar: 'Ask for your picture.',
  setup_set_soul: 'Write your SOUL.md.',
  setup_recruit_team: 'Create your coder and reviewer.',
  setup_create_tim: 'Create a TIM.',
  setup_finish: 'End the welcome.',
  ui_render: 'Show an HTML card in your chat.',
  ui_document_get: 'State of a ui_render card.',
  chrome_tabs: 'Tabs the person lent this turn. To browse, use the chrome tools.',
  chrome_tab_act: 'Act on a lent tab.',
};
