import { readFileSync, writeFileSync } from 'fs';
import path from 'path';
import { clerkJSScriptUrl } from '@clerk/shared/loadClerkJsScript';
import { parsePublishableKey } from '@clerk/shared/keys';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type HtmlTagDescriptor, type Plugin } from 'vite';

const rawPort = process.env.PORT;

if (!rawPort) {
  throw new Error(
    'PORT environment variable is required but was not provided.',
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const basePath = process.env.BASE_PATH;

if (!basePath) {
  throw new Error(
    'BASE_PATH environment variable is required but was not provided.',
  );
}

// The code each address needs, so it downloads beside the main script instead
// of after it. Someone already signed in goes from / straight to their mail:
// Gmail when lib/linked.ts remembers a link, otherwise the trial inbox.
const pages: Record<string, string> = {
  '/': 'welcome',
  '/demo': 'welcome',
  '/inbox': 'mail',
  '/gmail': 'gmail',
};
function startEarly(base: string): Plugin {
  const publishableKey = process.env.VITE_CLERK_PUBLISHABLE_KEY;
  const proxyUrl = process.env.VITE_CLERK_PROXY_URL;
  return {
    name: 'start-early',
    transformIndexHtml: {
      order: 'post',
      handler(_html, { bundle, chunk: entry }) {
        const files: Record<string, string[]> = {};
        for (const [route, page] of Object.entries(pages)) {
          const found = Object.values(bundle ?? {}).find(
            (c) =>
              c.type === 'chunk' &&
              c.facadeModuleId?.endsWith(`/src/pages/${page}.tsx`),
          );
          if (found?.type !== 'chunk') continue;
          files[route] = [found.fileName, ...found.imports].filter(
            (f) => f !== entry?.fileName && !entry?.imports.includes(f),
          );
        }
        const script = `(function(base,files){
          var signedIn=/(^|; )__session=/.test(document.cookie),page=location.pathname.slice(base.length-1),linked="";
          try{linked=localStorage.getItem("shreemail.gmail")||""}catch(e){}
          var gmail=/ (readonly|modify)$/.test(linked);
          function ahead(rel,href){var link=document.createElement("link");link.rel=rel;link.crossOrigin="";link.href=href;document.head.append(link)}
          if(signedIn&&page==="/")page=gmail?"/gmail":"/inbox";
          if(signedIn&&(page==="/inbox"||page==="/gmail"&&!/ none$/.test(linked)))document.documentElement.classList.add("signed-in");
          if(signedIn&&gmail&&page==="/gmail")ahead("preconnect","https://gmail.googleapis.com");
          (files[page]||[]).forEach(function(file){ahead("modulepreload",base+file)});
        })(${JSON.stringify(base)},${JSON.stringify(files)})`;
        const tags: HtmlTagDescriptor[] = [
          {
            tag: 'script',
            children: script.replace(/\n\s*/g, ''),
            injectTo: 'head-prepend',
          },
        ];
        if (publishableKey) {
          const api = parsePublishableKey(publishableKey)?.frontendApi;
          // Clerk's React package looks for this tag before adding its own.
          tags.push(
            {
              tag: 'link',
              attrs: {
                rel: 'preconnect',
                crossorigin: 'anonymous',
                href: proxyUrl ?? `https://${api}`,
              },
              injectTo: 'head-prepend',
            },
            {
              tag: 'script',
              attrs: {
                async: true,
                crossorigin: 'anonymous',
                'data-clerk-js-script': true,
                'data-clerk-publishable-key': publishableKey,
                ...(proxyUrl ? { 'data-clerk-proxy-url': proxyUrl } : {}),
                src: clerkJSScriptUrl({ publishableKey, proxyUrl }),
              },
              injectTo: 'head',
            },
          );
        }
        return tags;
      },
    },
  };
}

/**
 * Writes the privacy policy as a page without scripts. Google, search engines
 * and anybody who blocks them can read it.
 */
function plainPolicy(base: string): Plugin {
  const title = 'Privacy policy and terms · ShreeMail';
  const about =
    'How ShreeMail accesses, uses, stores, shares, protects and deletes data, including Google user data.';
  return {
    name: 'plain-policy',
    apply: 'build',
    writeBundle({ dir }, bundle) {
      const app = bundle['index.html'];
      if (app?.type !== 'asset') throw new Error('The page is missing.');
      const policy = readFileSync(
        path.resolve(import.meta.dirname, 'src/pages/notices.html'),
        'utf8',
      ).replaceAll('%BASE_URL%', base);
      let page = String(app.source);
      const put = (place: RegExp, text: string) => {
        if (!place.test(page)) throw new Error(`No ${place} in the page.`);
        page = page.replace(place, () => text);
      };
      put(/<title>.*?<\/title>/, `<title>${title}</title>`);
      put(/<meta name="description"[^>]*>/, `<meta name="description" content="${about}" />`);
      put(/<body>[\s\S]*<\/body>/, `<body>\n${policy}</body>`);
      // It needs none of the app. Only the choice of light or dark stays.
      page = page
        .replace(/\s*<script\b[\s\S]*?<\/script>/g, (script) =>
          script.includes('shreemail-theme') ? script : '',
        )
        .replace(/\s*<link rel="(modulepreload|preconnect)"[^>]*>/g, '');
      writeFileSync(path.join(dir!, 'notices.html'), page);
    },
  };
}

export default defineConfig({
  base: basePath,
  plugins: [
    react(),
    startEarly(basePath),
    plainPolicy(basePath),
    tailwindcss({ optimize: false }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
    },
    dedupe: ['react', 'react-dom'],
  },
  root: path.resolve(import.meta.dirname),
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist/public'),
    emptyOutDir: true,
    license: { fileName: 'third-party-notices.txt' },
  },
  server: {
    port,
    strictPort: true,
    host: '0.0.0.0',
    allowedHosts: true,
    fs: {
      strict: true,
    },
  },
  preview: {
    port,
    host: '0.0.0.0',
    allowedHosts: true,
  },
});
