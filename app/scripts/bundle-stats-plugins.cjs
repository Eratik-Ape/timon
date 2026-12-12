/**
 * Writes `<distDir>/bundle-modules.json`: for each client chunk file, the
 * modules it carries, their source size and their static importers. Built
 * from webpack's own chunk graph — no analyzer dependency to ship or audit
 * for one diagnostic.
 */
class BundleModulesPlugin {
  apply(compiler) {
    // Importers are read before optimization: module concatenation drops the
    // connections inside a concatenated group, which hid most of the graph.
    const importers = new Map();
    compiler.hooks.compilation.tap('BundleModulesPlugin', (compilation) => {
      compilation.hooks.finishModules.tap('BundleModulesPlugin', (modules) => {
        for (const m of modules) {
          const from = new Set();
          for (const c of compilation.moduleGraph.getIncomingConnections(m)) {
            // Static importers only: an `import()`, and the weak
            // `require.resolveWeak` next/dynamic adds next to it, are exactly
            // what does NOT hold a module in a chunk.
            if (c.originModule && c.dependency?.type !== 'import()' && !c.dependency?.weak) from.add(c.originModule);
          }
          importers.set(m, from);
        }
      });
    });
    compiler.hooks.afterEmit.tapPromise('BundleModulesPlugin', async (compilation) => {
      const { writeFile } = await import('node:fs/promises');
      const { join } = await import('node:path');
      const name = (m) => m.readableIdentifier(compilation.requestShortener).replace(/^.*!/, '');
      const out = {};
      for (const chunk of compilation.chunks) {
        const modules = [];
        for (const m of compilation.chunkGraph.getChunkModulesIterable(chunk)) {
          // A concatenated module hides its parts: list them, not the wrapper.
          for (const inner of m.modules ?? [m]) {
            const from = [...(importers.get(inner) ?? [])].map(name);
            modules.push({ name: name(inner), size: inner.size(), importers: from });
          }
        }
        for (const file of chunk.files) if (file.endsWith('.js')) out[file] = modules;
      }
      await writeFile(join(compiler.outputPath, 'bundle-modules.json'), JSON.stringify(out));
    });
  }
}

/**
 * Writes `<distDir>/app-entry-files.json`, `{ pages: { '/chat/page': files[] } }`:
 * the JS the browser loads for each App Router entry, the shape of the
 * `app-build-manifest.json` Next 15 wrote and Next 16 no longer does. Same
 * rule as Next's own plugin: the `main-app` runtime files, then the entry's.
 */
class AppEntryFilesPlugin {
  apply(compiler) {
    compiler.hooks.afterEmit.tapPromise('AppEntryFilesPlugin', async (compilation) => {
      const { writeFile } = await import('node:fs/promises');
      const { join } = await import('node:path');
      const js = (entry) => (entry ? [...entry.getFiles()].filter((f) => f.endsWith('.js') && !f.includes('.hot-update.')) : []);
      const main = js(compilation.entrypoints.get('main-app'));
      const pages = {};
      for (const [name, entry] of compilation.entrypoints) {
        if (!name.startsWith('app/')) continue;
        pages[name.slice('app'.length)] = [...new Set([...main, ...js(entry)])];
      }
      await writeFile(join(compiler.outputPath, 'app-entry-files.json'), JSON.stringify({ pages }));
    });
  }
}

module.exports = { AppEntryFilesPlugin, BundleModulesPlugin };
