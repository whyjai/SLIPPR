/**
 * Send sports research (graphics and text) to the sports-plays Telegram chat,
 * kept apart from the Phantom trading bot's chat.
 *
 *   npx tsx scripts/research/send-telegram.mts chat-id                 # print chat ids that messaged the sports bot
 *   npx tsx scripts/research/send-telegram.mts text "message"
 *   npx tsx scripts/research/send-telegram.mts photos "caption" a.png b.png   # 1-10 images as one album
 *
 * Needs SPORTS_TELEGRAM_TOKEN and SPORTS_TELEGRAM_CHAT_ID in .env.local.
 */
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

const env = Object.fromEntries(
  ['.env.local', '.env'].flatMap((f) => { try { return readFileSync(f, 'utf8').split('\n'); } catch { return []; } })
    .map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2].replace(/^"|"$/g, '')]),
);
const TOKEN = process.env.SPORTS_TELEGRAM_TOKEN ?? env.SPORTS_TELEGRAM_TOKEN;
const CHAT = process.env.SPORTS_TELEGRAM_CHAT_ID ?? env.SPORTS_TELEGRAM_CHAT_ID;
if (!TOKEN) throw new Error('SPORTS_TELEGRAM_TOKEN missing from .env.local');
const api = (method: string) => `https://api.telegram.org/bot${TOKEN}/${method}`;

const [mode, ...args] = process.argv.slice(2);
if (mode === 'chat-id') {
  const j = await fetch(api('getUpdates')).then((r) => r.json());
  const chats = new Map<number, string>();
  for (const u of j.result ?? []) {
    const c = (u.message ?? u.channel_post ?? u.my_chat_member)?.chat;
    if (c) chats.set(c.id, `${c.type} · ${c.title ?? c.username ?? c.first_name ?? ''}`);
  }
  if (!chats.size) console.log('No messages yet: add the bot to the chat and send it any message, then rerun.');
  for (const [id, label] of chats) console.log(`${id}  ${label}`);
} else {
  if (!CHAT) throw new Error('SPORTS_TELEGRAM_CHAT_ID missing from .env.local (run the chat-id mode first)');
  let res: Response;
  if (mode === 'text') {
    res = await fetch(api('sendMessage'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: CHAT, text: args.join(' ') }) });
  } else if (mode === 'photos') {
    const [caption, ...files] = args;
    if (!files.length || files.length > 10) throw new Error('photos needs 1-10 image paths');
    const form = new FormData();
    form.set('chat_id', CHAT);
    form.set('media', JSON.stringify(files.map((_, i) => ({ type: 'photo', media: `attach://p${i}`, ...(i === 0 && caption ? { caption } : {}) }))));
    files.forEach((f, i) => form.set(`p${i}`, new Blob([readFileSync(f)], { type: 'image/png' }), basename(f)));
    res = await fetch(api('sendMediaGroup'), { method: 'POST', body: form });
  } else {
    throw new Error('usage: send-telegram.mts <chat-id|text|photos> ...');
  }
  const j = await res.json();
  if (!j.ok) throw new Error(`Telegram: ${j.description}`);
  console.log('sent');
}
