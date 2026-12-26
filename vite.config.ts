/// <reference types="vitest/config" />
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig, type Plugin } from 'vite'

const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')

function serviceWorker(): Plugin {
  let out = ''
  return {
    name: 'service-worker',
    apply: 'build',
    configResolved(c) {
      out = join(c.root, c.build.outDir)
    },
    closeBundle() {
      const files = Object.fromEntries(
        (readdirSync(out, { recursive: true }) as string[])
          .filter(f => f !== 'sw.js' && statSync(join(out, f)).isFile())
          .sort()
          .map(f => [f.replaceAll('\\', '/'), sha(readFileSync(join(out, f)))]),
      )
      const list = JSON.stringify(files)
      const source = readFileSync(new URL('./src/sw.js', import.meta.url), 'utf8')
      const version = JSON.stringify(sha(list + source).slice(0, 12))
      writeFileSync(join(out, 'sw.js'), source.replace('__VERSION__', version).replace('__FILES__', list))
    },
  }
}

// GitHub Pages cannot send headers
const csp: Plugin = {
  name: 'csp',
  apply: 'build',
  transformIndexHtml: () => [
    {
      tag: 'meta',
      injectTo: 'head-prepend',
      attrs: {
        'http-equiv': 'Content-Security-Policy',
        content: [
          "default-src 'self'",
          "script-src 'self' 'wasm-unsafe-eval'", // Argon2 is wasm
          "object-src 'none'",
          "base-uri 'none'",
          "form-action 'none'",
        ].join('; '),
      },
    },
  ],
}

export default defineConfig({
  base: './',
  build: { target: 'es2022', license: { fileName: 'licenses.txt' } },
  plugins: [csp, serviceWorker()],
  test: { include: ['tests/**/*.test.ts'], testTimeout: 20_000 },
})
