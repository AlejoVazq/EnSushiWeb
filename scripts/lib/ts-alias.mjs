// Lets `node` run the app's TypeScript directly (Node strips the types): resolves "@/…" to src/ and imports without
// an extension to their .ts file. Used by `npm run adelantar-prueba`.
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const src = fileURLToPath(new URL('../../src/', import.meta.url));

const withExtension = (path) => [path, `${path}.ts`, `${path}.tsx`, `${path}/index.ts`].find((candidate) => existsSync(candidate) && /\.\w+$/.test(candidate));

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@/')) {
      const found = withExtension(src + specifier.slice(2));
      if (found) return nextResolve(pathToFileURL(found).href, context);
    }
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL?.startsWith('file:') && !/\.\w+$/.test(specifier)) {
      const found = withExtension(fileURLToPath(new URL(specifier, context.parentURL)));
      if (found) return nextResolve(pathToFileURL(found).href, context);
    }
    return nextResolve(specifier, context);
  },
});
