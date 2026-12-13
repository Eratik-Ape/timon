/** @param {import('@timon-ai/sdk').PluginContext} ctx */
export async function apply(ctx) {
  const [http, spawn] = await Promise.all([
    ctx.permissions.request({
      permission: 'http:outbound',
      host: 'status.example.com',
      reason: 'Read the status service for a project report.',
    }),
    ctx.permissions.request({
      permission: 'missions:spawn',
      reason: 'Start an agent to prepare the project report.',
    }),
  ]);
  ctx.log.info('Status service access', http.status);
  ctx.log.info('Mission spawning', spawn.status);
}
