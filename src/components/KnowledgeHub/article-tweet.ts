export type TweetNode = {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: TweetNode[]
}

const tweetHosts = new Set(['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com'])

export function tweetIdFromUrl(href: unknown): string | null {
  if (typeof href !== 'string') return null
  try {
    const url = new URL(href)
    if (url.protocol !== 'https:' || !tweetHosts.has(url.hostname) || url.username || url.password || url.port)
      return null
    return (
      /^\/(?:[A-Za-z0-9_]+|i\/web)\/status\/([1-9]\d{0,24})(?:\/(?:photo|video)\/[1-9]\d*)?\/?$/.exec(
        url.pathname,
      )?.[1] ?? null
    )
  } catch {
    return null
  }
}

function nonWhitespaceChildren(node: TweetNode) {
  return (node.children ?? []).filter(child => child.type !== 'text' || child.value?.trim())
}

function standaloneTweetLink(node: TweetNode): string | null {
  if (node.tagName === 'a') return tweetIdFromUrl(node.properties?.href)
  if (node.tagName !== 'blockquote' && node.tagName !== 'p') return null
  const children = nonWhitespaceChildren(node)
  const onlyChild = children.length === 1 ? children[0] : undefined
  // An enclosing quote is still a quote; only its innermost post link embeds.
  return onlyChild && onlyChild.tagName !== 'blockquote' ? standaloneTweetLink(onlyChild) : null
}

/** Recognize explicit exported embeds and Markdown quotes containing only a post link. */
export function articleTweetId(node: TweetNode): string | null {
  const className = node.properties?.className
  const classes = Array.isArray(className) ? className : typeof className === 'string' ? className.split(/\s+/) : []
  if (!classes.includes('twitter-tweet')) return standaloneTweetLink(node)

  // The final direct post link is the attribution in Twitter's exported HTML.
  // Links quoted inside the post must not select a different embedded post.
  const direct = (node.children ?? [])
    .filter(child => child.tagName === 'a')
    .map(child => tweetIdFromUrl(child.properties?.href))
    .filter((id): id is string => id !== null)
  if (direct.length) return direct.at(-1) ?? null

  const ids: string[] = []
  const visit = (child: TweetNode) => {
    if (child.tagName === 'blockquote') return
    const id = child.tagName === 'a' ? tweetIdFromUrl(child.properties?.href) : null
    if (id) ids.push(id)
    child.children?.forEach(visit)
  }
  node.children?.forEach(visit)
  return ids.at(-1) ?? null
}
