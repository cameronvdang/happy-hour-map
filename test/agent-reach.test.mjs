import test from 'node:test';
import assert from 'node:assert/strict';
import { threadId, parseThread, searchUrls } from '../tools/agent_reach_rules.mjs';

// The layout Agent Reach 1.6 returns for `agent-reach reddit read <url> --backend public-web`. Names are made up.
const TEXT = `# Best happy hours near SoMa? : r/AskSF
URL: https://www.reddit.com/r/AskSF/comments/1abc23/best_happy_hours_near_soma/
Published: 2026-01-28
Author: u/someone

# Best happy hours near SoMa?

Posted by **u/someone** in r/AskSF · 41 points · 3 comments · January 28, 2026 at 7:26 PM UTC

Taking my boss out. Where should we go?

## Top comments (3 shown of 3 reported)

**u/first** · 14 points · January 28, 2026 at 10:10 PM UTC
> Example Tavern is a beautiful spot.
>
> Their oysters are $2 until 6.

**u/second** · 1 point · January 28, 2026 at 8:01 PM UTC
> Sample Cantina, right by the ballpark

**u/third** · -2 points · January 28, 2026 at 7:49 PM UTC
> Nowhere, it is all too expensive.`;

const item = { url: 'https://www.reddit.com/r/AskSF/comments/1abc23/best_happy_hours_near_soma/', text: TEXT };

test('threadId reads the id from a thread link and refuses other links', () => {
  assert.equal(threadId(item.url), '1abc23');
  assert.equal(threadId('https://old.reddit.com/r/AskSF/comments/1abc23/'), '1abc23');
  assert.equal(threadId('https://www.reddit.com/r/AskSF/'), null);
  assert.equal(threadId('https://example.com/r/AskSF/comments/1abc23/x/'), null);
  assert.equal(threadId('not a link'), null);
});

test('parseThread turns the text into the thread the counter takes', () => {
  const t = parseThread(item);
  assert.equal(t.id, '1abc23');
  assert.equal(t.subreddit, 'AskSF');
  assert.equal(t.title, 'Best happy hours near SoMa?');
  assert.equal(t.url, item.url);
  assert.equal(t.score, 41);
  assert.equal(t.text, 'Taking my boss out. Where should we go?');
  assert.deepEqual(t.comments, [
    { text: 'Example Tavern is a beautiful spot.\n\nTheir oysters are $2 until 6.', score: 14 },
    { text: 'Sample Cantina, right by the ballpark', score: 1 },
    { text: 'Nowhere, it is all too expensive.', score: -2 },
  ]);
});

test('parseThread keeps no usernames', () => {
  assert.doesNotMatch(JSON.stringify(parseThread(item)), /someone|first|second|third/);
});

test('parseThread still gives a thread when the text has no comments or score', () => {
  const t = parseThread({ url: item.url, title: 'A title : r/AskSF', text: 'Just some words.' });
  assert.equal(t.title, 'A title');
  assert.equal(t.subreddit, 'AskSF');
  assert.equal(t.score, 0);
  assert.deepEqual(t.comments, []);
  assert.equal(t.text, 'Just some words.');
});

test('parseThread refuses an item that is not a Reddit thread', () => {
  assert.equal(parseThread({ url: 'https://example.com/post', text: TEXT }), null);
  assert.equal(parseThread(null), null);
});

test('searchUrls lists each thread once, in the order found', () => {
  const results = [
    { ok: true, items: [{ url: item.url }, { url: 'https://www.reddit.com/r/sanfrancisco/comments/9zz/x/' }] },
    { ok: true, items: [{ url: 'https://old.reddit.com/r/AskSF/comments/1abc23/' }, { url: 'https://www.reddit.com/r/AskSF/' }] },
    { ok: false, items: null },
  ];
  assert.deepEqual(searchUrls(results), [item.url, 'https://www.reddit.com/r/sanfrancisco/comments/9zz/x/']);
});
