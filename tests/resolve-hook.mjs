// Resolve extensionless relative imports in src/ to .ts files so Node can load the pure logic directly.
export async function resolve(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context);
  } catch (err) {
    const relative = specifier.startsWith('./') || specifier.startsWith('../');
    const hasExtension = /\.[a-zA-Z0-9]+$/.test(specifier);
    if (relative && !hasExtension && context.parentURL) {
      for (const ext of ['.ts', '.tsx']) {
        try {
          return await nextResolve(specifier + ext, context);
        } catch {
          // Try the next extension.
        }
      }
    }
    throw err;
  }
}
