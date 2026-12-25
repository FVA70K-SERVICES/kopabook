// POST /api/chat/transcript - email chat transcript to visitor (for real)
import { sendMail, transcriptEmail } from '../_mail.js';

export async function onRequestPost({ request, env }) {
  try {
    const { sessionId, email } = await request.json();
    const to = String(email || '').trim();
    if (!sessionId || !to || !to.includes('@')) {
      return Response.json({ error: 'Valid sessionId and email required' }, { status: 400 });
    }

    // Get messages
    const msgs = await env.KOPABOOK_DB.prepare(
      'SELECT sender, message, created_at FROM chat_messages WHERE session_id = ? ORDER BY created_at ASC LIMIT 200'
    ).bind(sessionId).all();

    const session = await env.KOPABOOK_DB.prepare(
      'SELECT visitor_name, site_id FROM chat_sessions WHERE id = ?'
    ).bind(sessionId).first();

    if (!msgs.results.length) {
      return Response.json({ error: 'No messages found' }, { status: 404 });
    }

    const visitorName = session?.visitor_name || 'Visitor';
    const dateStr = new Date().toLocaleDateString('en-NG', { day: 'numeric', month: 'long', year: 'numeric' });

    const messages = msgs.results.map((m) => ({
      who: m.sender === 'visitor' ? visitorName
        : m.sender === 'bot' ? 'Kopa Bot' : 'Support Agent',
      time: new Date(m.created_at).toLocaleTimeString('en-NG', { hour: '2-digit', minute: '2-digit' }),
      message: m.message,
    }));
    await sendMail(env, { to, ...transcriptEmail({ visitorName, dateStr, messages }) });

    return Response.json({ ok: true, sent: true });
  } catch (e) {
    return Response.json({ error: 'Could not send the transcript email. Please try again later.' }, { status: 500 });
  }
}
