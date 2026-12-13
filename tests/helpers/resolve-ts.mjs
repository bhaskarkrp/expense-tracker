// Lets Node resolve the app's extension-less imports ("../lib/dates") to .ts files.
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(specifier, context, next) {
    try { return await next(specifier, context); }
    catch (e) {
      if (specifier.startsWith('.') && !/\\.[cm]?[jt]sx?$/.test(specifier)) {
        for (const ext of ['.ts', '.tsx', '/index.ts']) {
          try { return await next(specifier + ext, context); } catch {}
        }
      }
      throw e;
    }
  }
`));
