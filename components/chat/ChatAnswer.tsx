'use client';

import Markdown, { type Components } from 'react-markdown';
import Link from '../ui/AppLink';
import { safeChatHref } from '@/lib/chat/client/text';

// Model text → React elements. react-markdown escapes HTML; there is no
// rehype-raw and skipHtml drops it entirely. No images. A link works only if
// it points at a page of this app; any other link is shown as its text.
const COMPONENTS: Components = {
  a: ({ href, children }) => {
    const safe = safeChatHref(href);
    return safe ? <Link href={safe}>{children}</Link> : <span>{children}</span>;
  }
};

export default function ChatAnswer({ text }: { text: string }) {
  return (
    <Markdown skipHtml disallowedElements={['img']} urlTransform={(url) => safeChatHref(url) ?? ''} components={COMPONENTS}>
      {text}
    </Markdown>
  );
}
