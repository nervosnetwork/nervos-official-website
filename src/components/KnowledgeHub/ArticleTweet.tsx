import type { ComponentProps, ReactNode } from 'react'
import { EmbeddedTweet, useTweet } from 'react-tweet'
import { articleTweetId, type TweetNode } from './article-tweet'
import styles from './article-tweet.module.scss'

function ArticleTweet({
  id,
  children,
  quoteProps,
}: {
  id: string
  children?: ReactNode
  quoteProps: ComponentProps<'blockquote'>
}) {
  // The Pages Router hook fetches only in the browser; article builds do not
  // depend on X being available. Retain the source quote and link while loading
  // and when a post has been deleted, made private or cannot be fetched.
  const { data, isLoading } = useTweet(id)
  if (isLoading || !data) return <blockquote {...quoteProps}>{children}</blockquote>
  return (
    <div className={styles.embed} data-tweet-card={id} data-theme="light">
      <EmbeddedTweet tweet={data} />
    </div>
  )
}

export function ArticleTweetBlockquote({
  children,
  node,
  ...quoteProps
}: ComponentProps<'blockquote'> & { node: TweetNode }) {
  const id = articleTweetId(node)
  return id ? (
    <ArticleTweet id={id} quoteProps={quoteProps}>
      {children}
    </ArticleTweet>
  ) : (
    <blockquote {...quoteProps}>{children}</blockquote>
  )
}
