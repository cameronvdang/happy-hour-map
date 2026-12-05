// Turns what Agent Reach returns for a Reddit thread into the thread tools/reddit_picks.mjs counts.
// Agent Reach (github.com/Panniantong/Agent-Reach) gives a thread as one block of Markdown. Pure: test/agent-reach.test.mjs.

const THREAD = /^https?:\/\/(?:[a-z]+\.)?reddit\.com\/r\/([A-Za-z0-9_]+)\/comments\/([a-z0-9]+)(?:\/|$)/i;

/** The id in a reddit.com thread link, or null. */
export function threadId(url) {
  return String(url ?? '').match(THREAD)?.[2] ?? null;
}

const points = (line) => { const m = line.match(/· (-?\d[\d,]*) points?\b/); return m ? Number(m[1].replace(/,/g, '')) : 0; };
const COMMENT_HEAD = /^\*\*u\/[^*]+\*\* · /;
const POSTED = /^Posted by \*\*u\/[^*]+\*\* in r\//;

/**
 * { id, subreddit, title, url, score, text, comments: [{ text, score }] } from one Agent Reach item, or null when
 * the item is not a Reddit thread. Usernames are dropped: the counter needs the words and the votes only.
 */
export function parseThread(item) {
  const url = item?.url;
  const link = String(url ?? '').match(THREAD);
  if (!link) return null;
  const lines = String(item.text ?? '').split('\n');
  const heading = lines.find((l) => l.startsWith('# '))?.slice(2) ?? item.title ?? '';
  const title = heading.replace(/\s+:\s+r\/[A-Za-z0-9_]+\s*$/, '').trim();

  const posted = lines.findIndex((l) => POSTED.test(l));
  const commentsAt = lines.findIndex((l) => l.startsWith('## Top comments'));
  const bodyEnd = commentsAt >= 0 ? commentsAt : lines.length;
  // Without the "Posted by" line there is no header to skip: the whole text is the post.
  const body = (posted >= 0 ? lines.slice(posted + 1, bodyEnd) : lines.slice(0, bodyEnd).filter((l) => !l.startsWith('# ')))
    .join('\n').trim();

  const comments = [];
  let open = null;
  for (const line of commentsAt >= 0 ? lines.slice(commentsAt + 1) : []) {
    if (COMMENT_HEAD.test(line)) { open = { text: [], score: points(line) }; comments.push(open); }
    else if (open && line.startsWith('>')) open.text.push(line.replace(/^> ?/, ''));
  }
  return {
    id: link[2], subreddit: link[1], title, url,
    score: posted >= 0 ? points(lines[posted]) : 0,
    text: body,
    comments: comments.map((c) => ({ text: c.text.join('\n').trim(), score: c.score })),
  };
}

/** Thread links from several `agent-reach reddit search` answers: each thread once, in the order found. */
export function searchUrls(results) {
  const seen = new Map();
  for (const result of results || []) {
    for (const item of (result?.ok && result.items) || []) {
      const id = threadId(item?.url);
      if (id && !seen.has(id)) seen.set(id, item.url);
    }
  }
  return [...seen.values()];
}
