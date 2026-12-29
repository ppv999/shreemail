import { createHash } from 'crypto';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import path from 'path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';
import { firstRequest } from './src/lib/early';
import { crops } from './src/lib/photos';

// Settings of this computer. What is set already stays as it is.
const settings = path.resolve(import.meta.dirname, '../../.env');
if (existsSync(settings)) process.loadEnvFile(settings);

const rawPort = process.env.PORT || '3000';
const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const basePath = process.env.BASE_PATH || '/';

// While developing, the server runs beside the pages (see its "dev" script).
const api = `http://127.0.0.1:${process.env.API_PORT || 3001}`;

// The code each address needs, so it downloads beside the main script instead
// of after it. Someone already signed in goes from / straight to their mail:
// Gmail when lib/linked.ts remembers a link, otherwise the trial inbox.
const pages: Record<string, string> = {
  '/': 'welcome',
  '/demo': 'demo',
  '/inbox': 'mail',
  '/gmail': 'gmail',
  '/sign-in': 'sign-in',
  '/account': 'account',
  '/admin': 'admin',
};
function startEarly(base: string): Plugin {
  const { tall, wide } = crops(base, 'fetch');
  const hero = [tall, { ...wide, src: undefined }];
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
        const script = `(function(base,files,hero,asks){
          var who=((location.protocol==="https:"?/(?:^|; )__Host-person=(\\d+)/:/(?:^|; )person=(\\d+)/).exec(document.cookie)||[])[1],signedIn=!!who,page=location.pathname.slice(base.length-1),direct=page==="/gmail",linked="",frame="";
          try{linked=localStorage.getItem("shreemail.gmail")||""}catch(e){}
          if(linked.indexOf(who+" "))linked="";
          var gmail=/ (readonly|modify)$/.test(linked);
          function ahead(rel,href){var link=document.createElement("link");link.rel=rel;link.crossOrigin="";link.href=href;document.head.append(link)}
          var ask=page==="/"&&!linked?"/gmail":"";
          if(signedIn&&page==="/")page=gmail?"/gmail":"/inbox";
          ask=asks[ask||page];
          if(ask&&page==="/gmail"){var name=/^[\\w-]{16}$/,box=direct&&new URLSearchParams(location.search).get("mailbox")||"";if(!name.test(box))try{var known=JSON.parse(localStorage.getItem("shreemail.gmail.mailboxes"));box=known.owner===who&&known.list.some(function(one){return one.id===known.open})?known.open:""}catch(e){box=""}if(typeof box==="string"&&name.test(box))ask+="?mailbox="+box}
          if(signedIn&&(page==="/inbox"||page==="/gmail"&&!/ none$/.test(linked)))frame="mail";
          else if(page==="/demo")frame="demo";
          else if(!signedIn)frame=page==="/"?"home":page==="/sign-in"?"sign-in":"";
          if(frame)document.documentElement.dataset.frame=frame;
          if(signedIn&&ask){var answer=fetch(ask);answer.catch(function(){});window.early={who:who,url:ask,answer:answer}}
          if(signedIn&&gmail&&page==="/gmail")ahead("preconnect","https://gmail.googleapis.com");
          (files[page]||[]).forEach(function(file){ahead("modulepreload",base+file)});
          if(page==="/")hero.forEach(function(crop){var link=document.createElement("link");link.rel="preload";link.as="image";link.fetchPriority="high";link.media=crop.media;link.imageSrcset=crop.srcSet;link.imageSizes=crop.sizes||"";document.head.append(link)});
        })(${JSON.stringify(base)},${JSON.stringify(files)},${JSON.stringify(hero)},${JSON.stringify(firstRequest)})`;
        return [
          {
            tag: 'script',
            children: script.replace(/\n\s*/g, ''),
            injectTo: 'head-prepend',
          },
        ];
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

/**
 * Writes sw.js, which keeps the app in the browser. With `keep` off it instead
 * removes itself and its files from every browser that has it.
 */
function keepFiles(base: string, keep: boolean): Plugin {
  return {
    name: 'keep-files',
    apply: 'build',
    config: () => ({
      define: { 'import.meta.env.VITE_KEEP_APP': JSON.stringify(keep) },
    }),
    writeBundle({ dir }, bundle) {
      const gone = `self.addEventListener("install",()=>self.skipWaiting());
self.addEventListener("activate",(e)=>e.waitUntil(caches.keys().then((all)=>Promise.all(all.filter((k)=>k.startsWith("shreemail-app-")).map((k)=>caches.delete(k)))).then(()=>self.registration.unregister())));
`;
      const page = readFileSync(path.join(dir!, 'index.html'));
      // Rarely opened screens, and letters few people need, come when asked for.
      const files = Object.values(bundle)
        .filter((f) =>
          f.type === 'chunk'
            ? !/\/pages\/(admin|connect|notices)\.tsx$/.test(f.facadeModuleId ?? '')
            : /\.css$|-basic-.*\.woff2$/.test(f.fileName),
        )
        .map((f) => base + f.fileName);
      const values: Record<string, unknown> = {
        BASE: base,
        FILES: files,
        PAGES: Object.keys(pages)
          .filter((page) => page !== '/admin')
          .map((page) => base + page.slice(1)),
        VERSION: createHash('sha256').update(page).digest('hex'),
        // The kept page has its headers with it, so new ones are a new release.
        RELEASE: createHash('sha256')
          .update(page)
          .update(
            readFileSync(
              path.resolve(import.meta.dirname, '../api-server/src/site.ts'),
            ),
          )
          .digest('hex'),
      };
      const script = readFileSync(
        path.resolve(import.meta.dirname, 'src/sw.js'),
        'utf8',
      ).replace(/\b(BASE|FILES|PAGES|VERSION|RELEASE)\b/g, (key) =>
        JSON.stringify(values[key]),
      );
      writeFileSync(path.join(dir!, 'sw.js'), keep ? script : gone);
    },
  };
}

export default defineConfig({
  base: basePath,
  plugins: [
    react(),
    startEarly(basePath),
    plainPolicy(basePath),
    keepFiles(basePath, true),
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
    proxy: { '/api': api, '/.well-known': api },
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
