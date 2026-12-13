'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
try { fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/).forEach(l => { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ''); }); } catch (e) { /* no .env file */ }
const PORT = process.env.PORT || 3000;
const MODEL = process.env.CLAUDE_MODEL || 'claude-sonnet-5-5';
const FILES = { '/': ['index.html', 'text/html'], '/index.html': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'] };

const decode = s => s.replace(/&amp;#39;|&#39;/g, "'").replace(/&amp;quot;|&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const STOP = new Set('the and for are but not you all can had her was one our out has have that this with from they will your what when where which who how why would there their about into than then them these those been being were just also very more most some such only over other like make made much many could should does did doing its it\'s i\'m don\'t that\'s going gonna want really because know get got let say said see way use used using yeah okay right thing things lot kind well now here still even'.split(' '));
const clean = s => s.replace(/["\[\]{}()<>#;]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);

/* ---------- Basic notes (no AI key needed) ---------- */
function splitSentences(text) {
  let s = (text.replace(/\s+/g, ' ').match(/[^.!?]+[.!?]+|[^.!?]+$/g) || []).map(x => x.trim()).filter(x => x.length > 25);
  if (s.length < 8 || text.length / s.length > 300) { // captions without punctuation
    const w = text.split(/\s+/); s = [];
    for (let i = 0; i < w.length; i += 25) s.push(w.slice(i, i + 25).join(' '));
  }
  return s;
}
const words = t => (t.toLowerCase().match(/[a-z']{3,}/g) || []).filter(w => !STOP.has(w));
function basicNotes(text, title) {
  const sents = splitSentences(text), freq = {};
  words(text).forEach(w => freq[w] = (freq[w] || 0) + 1);
  const score = s => { const u = [...new Set(words(s))]; return u.reduce((a, w) => a + (freq[w] || 0), 0) / Math.sqrt(s.length + 20); };
  const cut = s => s.length > 220 ? s.slice(0, 217) + '…' : s;
  const keyPoints = sents.map((s, i) => ({ s, i, sc: score(s) })).sort((a, b) => b.sc - a.sc).slice(0, 8).sort((a, b) => a.i - b.i).map(x => cut(x.s));
  const n = Math.min(6, Math.max(2, Math.round(sents.length / 8))), size = Math.ceil(sents.length / n), sections = [], questions = [];
  for (let i = 0; i < n; i++) {
    const chunk = sents.slice(i * size, (i + 1) * size); if (!chunk.length) break;
    const f = {}; words(chunk.join(' ')).forEach(w => f[w] = (f[w] || 0) + 1);
    const kw = Object.keys(f).sort((a, b) => f[b] - f[a]).slice(0, 3);
    const top = chunk.map(s => ({ s, sc: score(s) })).sort((a, b) => b.sc - a.sc).slice(0, 2).map(x => cut(x.s));
    sections.push({ heading: `Part ${i + 1}: ${kw.join(', ')}`, points: top });
    questions.push({ q: `What does the video say about ${kw.slice(0, 2).join(' and ')}?`, a: top[0] });
  }
  const terms = Object.keys(freq).sort((a, b) => freq[b] - freq[a]).slice(0, 8).map(t => ({ term: t, def: cut(sents.find(s => s.toLowerCase().includes(t)) || '') }));
  const flow = ['flowchart TD', `  S(["${clean(title || 'Start')}"])`];
  sections.forEach((s, i) => { flow.push(`  N${i}["${clean(s.heading)}"]`); flow.push(`  ${i ? 'N' + (i - 1) : 'S'} --> N${i}`); });
  flow.push('  E(["Review and self-test"])', `  N${sections.length - 1} --> E`);
  return { mode: 'basic', title: title || 'Video notes', summary: keyPoints.slice(0, 3).join(' '), keyPoints, sections, terms, questions, flowchart: flow.join('\n') };
}

/* ---------- AI notes (needs ANTHROPIC_API_KEY) ---------- */
async function aiNotes(text, title) {
  const prompt = `You are a study coach. From this video transcript, write notes that are effective for learning. Return ONLY valid JSON, no markdown fences, with this shape:
{"title":string,"summary":string (3-4 sentences),"keyPoints":[5-8 short strings],"sections":[{"heading":string,"points":[2-5 short strings]}],"terms":[{"term":string,"def":string}],"questions":[{"q":string,"a":string}] (5 self-test questions),"flowchart":string}
"flowchart" must be valid Mermaid code starting with "flowchart TD" showing the main ideas in the order they build on each other. Put every node label in double quotes, with no quotes, brackets or parentheses inside labels. Use at most 14 nodes.
Video title: ${title || 'unknown'}
Transcript:
${text.slice(0, 90000)}`;
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: MODEL, max_tokens: 4000, messages: [{ role: 'user', content: prompt }] })
  });
  const j = await r.json();
  if (!r.ok) throw new Error((j.error && j.error.message) || 'The AI service returned an error.');
  const raw = (j.content || []).map(c => c.text || '').join('').replace(/^```(?:json)?|```$/gm, '').trim();
  const d = JSON.parse(raw);
  if (!/^\s*(flowchart|graph)\s/i.test(d.flowchart || '')) d.flowchart = basicNotes(text, d.title).flowchart;
  return Object.assign(d, { mode: 'ai' });
}

/* ---------- YouTube transcript ---------- */
const ytId = u => { try { const x = new URL(u); if (!/(^|\.)(youtube\.com|youtu\.be)$/.test(x.hostname)) return ''; if (x.hostname === 'youtu.be') return x.pathname.slice(1); return x.searchParams.get('v') || (x.pathname.split('/')[2] || ''); } catch (e) { return ''; } };
async function fromYouTube(url) {
  const id = ytId(url);
  if (!/^[\w-]{11}$/.test(id)) throw new Error('That does not look like a YouTube video link.');
  let items;
  try { items = await require('youtube-transcript').YoutubeTranscript.fetchTranscript(id); }
  catch (e) { throw new Error('Could not get this video\'s captions (it may have none, or YouTube blocked the request). Download the video and upload it, or paste the transcript instead.'); }
  let title = '';
  try { const o = await (await fetch('https://www.youtube.com/oembed?format=json&url=https://www.youtube.com/watch?v=' + id)).json(); title = o.title || ''; } catch (e) { /* title is optional */ }
  return { text: decode(items.map(i => i.text).join(' ')), title };
}

async function makeNotes(body) {
  let text = String(body.transcript || '').trim(), title = String(body.title || '').trim();
  if (!text) { const y = await fromYouTube(String(body.url || '')); text = y.text; title = title || y.title; }
  if (text.length < 200) throw new Error('There is not enough text to make notes from. Try a longer video or transcript.');
  if (process.env.ANTHROPIC_API_KEY) { try { return await aiNotes(text, title); } catch (e) { const b = basicNotes(text, title); b.warning = 'AI notes failed (' + e.message + '), so these are basic notes.'; return b; } }
  return basicNotes(text, title);
}

if (require.main === module) {
  http.createServer((req, res) => {
    const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (req.method === 'GET' && req.url === '/api/status') return send(200, { ai: !!process.env.ANTHROPIC_API_KEY });
    if (req.method === 'POST' && req.url === '/api/notes') {
      let data = '';
      req.on('data', c => { data += c; if (data.length > 6e6) req.destroy(); });
      req.on('end', async () => { try { send(200, await makeNotes(JSON.parse(data || '{}'))); } catch (e) { send(400, { error: e.message }); } });
      return;
    }
    const f = FILES[req.url.split('?')[0]];
    if (req.method === 'GET' && f) { res.writeHead(200, { 'content-type': f[1] + '; charset=utf-8' }); return res.end(fs.readFileSync(path.join(__dirname, f[0]))); }
    res.writeHead(404); res.end('Not found');
  }).listen(PORT, () => console.log(`TrackMyPlans running at http://localhost:${PORT}  (${process.env.ANTHROPIC_API_KEY ? 'AI notes on' : 'basic notes mode'})`));
}
module.exports = { makeNotes, basicNotes };
