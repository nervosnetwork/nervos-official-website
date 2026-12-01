import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import vm from 'node:vm'
import { test } from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import ts from 'typescript'
import kbHubs from '../../../scripts/fixtures/load-kb-hubs.mjs'

const require = createRequire(import.meta.url)
const directory = path.dirname(fileURLToPath(import.meta.url))
const element = React.createElement
const styles = new Proxy({}, { get: (_, key) => key })

function load(filename, imports = {}) {
  const code = ts.transpileModule(fs.readFileSync(path.join(directory, filename), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const exports = {}
  vm.runInNewContext(code, {
    exports,
    URL,
    require: name => {
      if (name === 'react/jsx-runtime') return require(name)
      assert.ok(Object.hasOwn(imports, name), `Unexpected article dependency: ${name}`)
      return imports[name]
    },
  })
  return exports
}

const helpers = load('article-tweet.ts')
const twitter = 'https://twitter.com/author/status/1775728744453357778'
const x = 'https://x.com/author/status/2107837081313505768'
const exported = href =>
  `<blockquote class="twitter-tweet"><p lang="en">Original post with <strong>formatting</strong>.</p>— Author <a href="${href}">Post date</a></blockquote><script async src="https://platform.twitter.com/widgets.js"></script>`

function articleRenderer(sdk) {
  const tweet = load('ArticleTweet.tsx', {
    'react-tweet': sdk,
    './article-tweet': helpers,
    './article-tweet.module.scss': { default: styles },
  })
  return load('ContentArticle.tsx', {
    clsx: { default: (...values) => values.filter(Boolean).join(' ') },
    react: React,
    'next/image': {
      default: props => {
        const imageProps = { ...props }
        delete imageProps.unoptimized
        return element('img', imageProps)
      },
    },
    'next/link': { default: 'a' },
    'next/router': { useRouter: () => ({}) },
    'react-markdown': { default: ReactMarkdown },
    'remark-gfm': { default: remarkGfm },
    'rehype-raw': { default: rehypeRaw },
    'rehype-sanitize': { default: rehypeSanitize, defaultSchema },
    './ArticleTweet': tweet,
    './Home': { Icon: () => null },
    './Shared': { PreviewPage: 'main', DiscoverBanner: () => null, useActiveSection: () => '' },
    './Components': { ArrowButton: 'a', ArticleCard: () => null },
    './content': { formatArticleDate: () => 'Existing date' },
    './article-v2.module.scss': { default: styles },
    './pages-v2.module.scss': { default: styles },
    './markdown-headings': load('markdown-headings.ts'),
    './analytics': { trackKBEvent: () => undefined },
    '../../utils/kb-hubs': kbHubs,
    './ArticleLanguageLink': {
      ArticleContentLink: props => {
        const linkProps = { ...props }
        delete linkProps.languagesByArticle
        delete linkProps.currentLanguage
        return element('a', linkProps)
      },
    },
    './reading-progress': load('reading-progress.ts'),
    './article-discover-experiment': {
      ARTICLE_DISCOVER_DESKTOP_QUERY: '(min-width: 1024px)',
      ARTICLE_DISCOVER_EXPERIMENT_ID: 'article_discover_placement_v1',
      initializeArticleDiscoverExperiment: () => ({ variant: 'A', preview: false }),
    },
  }).ContentArticle
}

function render(markdown, state = { data: { id_str: 'loaded' }, isLoading: false }) {
  const requested = []
  const Component = articleRenderer({
    useTweet: id => {
      requested.push(id)
      return state
    },
    EmbeddedTweet: ({ tweet }) => element('article', { 'data-sdk-post': tweet.id_str }, 'Native tweet card'),
  })
  const html = renderToStaticMarkup(
    element(Component, {
      article: {
        id: 'tweet_article',
        title: 'Article title',
        subtitle: '',
        authors: [],
        date: null,
        language: 'en',
        canonicalPath: '/knowledge-base/tweet_article',
        readingMinutes: 5,
      },
      markdown,
      related: [],
      subjects: [],
      headings: [],
      hub: null,
    }),
  )
  return { html, requested }
}

test('only genuine HTTPS X/Twitter status URLs yield an embed ID', () => {
  for (const href of [
    twitter,
    x,
    `${x}?s=20#next`,
    x.replace('x.com', 'www.x.com'),
    twitter.replace('twitter.com', 'mobile.twitter.com'),
    'https://x.com/i/status/2107837081313505768',
    'https://twitter.com/i/web/status/2107837081313505768',
  ])
    assert.ok(helpers.tweetIdFromUrl(href), href)
  for (const href of [
    'javascript:alert(1)',
    'https://x.com.evil.example/author/status/123',
    'https://x.com@evil.example/author/status/123',
    'https://user@x.com/author/status/123',
    'https://x.com:8443/author/status/123',
    'http://x.com/author/status/123',
    'https://x.com/author',
    'https://x.com/author/status/not-a-number',
    'https://x.com/author/status/0',
    '//x.com/author/status/123',
  ])
    assert.equal(helpers.tweetIdFromUrl(href), null, href)
})

test('the real article sanitizer preserves the embed marker, removes scripts and renders X and Twitter cards', () => {
  const { html, requested } = render(`${exported(x)}\n\n${exported(twitter)}`)
  assert.deepEqual(requested, ['2107837081313505768', '1775728744453357778'])
  assert.equal((html.match(/data-tweet-card=/g) ?? []).length, 2)
  assert.ok(!html.includes('<script') && !html.includes('widgets.js'))
  assert.ok(html.includes('data-theme="light"'))
})

test('ordinary quotes and inline post citations remain intact while standalone quoted post links can embed', () => {
  const { html, requested } = render(
    `A normal [citation](${x}).\n\n> A normal quotation with a [citation](${x}).\n\n> [Read this post](${twitter})`,
  )
  assert.deepEqual(requested, ['1775728744453357778'])
  assert.ok(html.includes('A normal quotation with a'))
  assert.equal((html.match(/data-tweet-card=/g) ?? []).length, 1)
  const nestedLink = render(`> > [Read this post](${twitter})`)
  assert.deepEqual(nestedLink.requested, ['1775728744453357778'])
  assert.match(nestedLink.html, /<blockquote>\n<div[^>]*data-tweet-card=/)
})

test('nested tweet links and quotes select the attribution post without replacing the enclosing ordinary quote', () => {
  const nested = `<blockquote class="twitter-tweet"><p>A nested <a href="${twitter}">quoted reference</a>.</p><div><a href="${x}">Post date</a></div></blockquote>`
  const { html, requested } = render(`<blockquote><p>Preserve the outer quote.</p>${nested}</blockquote>`)
  assert.deepEqual(requested, ['2107837081313505768'])
  assert.ok(html.includes('<blockquote><p>Preserve the outer quote.</p>'))
  assert.ok(
    render('<blockquote cite="https://example.org/source"><p>Ordinary quote.</p></blockquote>').html.includes(
      '<blockquote cite="https://example.org/source">',
    ),
  )
  const attribution = render(
    `<blockquote class="twitter-tweet"><p><a href="${twitter}">quoted reference</a></p><a href="${x}">Post date</a></blockquote>`,
  )
  assert.deepEqual(attribution.requested, ['2107837081313505768'])
})

test('loading, deleted or inaccessible posts retain the original quote, formatting and link', () => {
  for (const state of [
    { isLoading: true },
    { data: null, isLoading: false },
    { error: new Error('Network unavailable'), isLoading: false },
  ]) {
    const { html } = render(exported(x), state)
    assert.match(html, /<blockquote\b[^>]*><p\b[^>]*>Original post with <strong>formatting<\/strong>\.<\/p>/)
    assert.ok(html.includes(`href="${x}"`))
    assert.ok(!html.includes('data-tweet-card') && !html.includes('<script'))
  }
})

test('invalid hosts, executable HTML and code examples never trigger tweet fetching', () => {
  const { html, requested } = render(
    `${exported('https://evil.example/author/status/123')}\n\n\`\`\`html\n${exported(x)}\n\`\`\`\n\n<iframe src="https://evil.example/"></iframe>`,
  )
  assert.deepEqual(requested, [])
  assert.ok(!html.includes('<iframe') && !html.includes('<script'))
  assert.ok(html.includes('&lt;blockquote'))
})

test('the real Pages Router tweet hook does not issue network requests during static rendering', async () => {
  const { useTweet } = await import(pathToFileURL(path.join(path.dirname(require.resolve('react-tweet')), 'hooks.js')))
  const originalFetch = globalThis.fetch
  let requests = 0
  globalThis.fetch = () => {
    requests++
    throw new Error('Static generation must not fetch tweets')
  }
  try {
    const Component = articleRenderer({ useTweet, EmbeddedTweet: () => assert.fail('No tweet data during SSR') })
    const html = renderToStaticMarkup(
      element(Component, {
        article: {
          id: 'ssr_post',
          title: 'SSR article',
          authors: [],
          date: null,
          language: 'en',
          canonicalPath: '/knowledge-base/ssr_post',
          readingMinutes: 1,
        },
        markdown: exported(x),
        subjects: [],
        headings: [],
        hub: null,
      }),
    )
    assert.equal(requests, 0)
    assert.ok(html.includes(`href="${x}"`))
    assert.ok(!html.includes('data-tweet-card'))
  } finally {
    globalThis.fetch = originalFetch
  }
})
