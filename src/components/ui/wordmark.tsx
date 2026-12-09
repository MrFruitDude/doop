import * as React from 'react'

import { cn } from '@/lib/utils'
import { Logo } from '../Logo'

/** The word "zoop" as the brand draws it (board 9): z and p in Fraunces,
 *  soft and wonky, and the two o's redrawn as Zoop's own eyes, glancing to
 *  the right. Hovering the lockup turns them to look at you. Sized by font-size,
 *  coloured by the text colour. */
function ZoopWord({ className, ...props }: React.ComponentProps<'span'>) {
  return (
    <span
      data-slot="zoop-word"
      aria-label="Zoop"
      role="img"
      className={cn(
        'group/word inline-flex items-baseline font-display leading-none font-bold tracking-[-0.02em]',
        className,
      )}
      {...props}
    >
      <span aria-hidden>z</span>
      <WordEye />
      <WordEye />
      <span aria-hidden>p</span>
    </span>
  )
}

function WordEye() {
  return (
    <span
      aria-hidden
      className="relative mx-[0.035em] inline-block size-[0.5em] translate-y-[0.005em] rounded-full border-[0.105em] border-current"
    >
      <span className="absolute top-1/2 left-1/2 size-[0.15em] translate-x-[-5%] translate-y-[-62%] rounded-full bg-current transition-transform duration-300 ease-out-quint group-hover/word:translate-x-[-50%] group-hover/word:translate-y-[-50%] motion-reduce:transition-none" />
    </span>
  )
}

/** Zoop's tile and the word, the lockup used in headers, the auth card and the footer. */
function Wordmark({
  size = 'md',
  className,
  children,
  ...props
}: React.ComponentProps<'span'> & { size?: 'sm' | 'md' }) {
  return (
    <span
      data-slot="wordmark"
      className={cn('flex items-center', size === 'sm' ? 'gap-2' : 'gap-2.5', className)}
      {...props}
    >
      <Logo className={size === 'sm' ? 'size-[26px]' : 'size-[30px]'} />
      {children ?? <ZoopWord className={size === 'sm' ? 'text-[21px]' : 'text-[25px]'} />}
    </span>
  )
}

export { Wordmark }
